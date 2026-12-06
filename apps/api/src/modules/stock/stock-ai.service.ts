import { Injectable, Logger } from '@nestjs/common';
import type { z } from 'zod';
import type { StockAskResultDTO, StockReconDTO, StockSummaryDTO, zStockAskInput } from '@reberon/contracts';
import { formatMoney } from '@reberon/utils';
import { AuditService } from '../../common/audit.service.js';
import type { AuthUser } from '../../common/auth.js';
import { DeepSeekClient } from '../concierge/deepseek.client.js';
import { StockService } from './stock.service.js';

const plus = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const ugx = (v: string | number) => formatMoney(BigInt(Math.round(Number(v))), 'UGX');

/**
 * The stock analyst. Every figure comes from the reconciliation engine; the model only reads,
 * compares, explains and suggests. Only stock and sales aggregates are sent — never guest data.
 */
const SYSTEM = `You are the stock and cost analyst for Reberon Hotel, a small hotel in Kapchorwa, Uganda.
You answer the owner and managers in short, plain English that a busy hotel owner understands at a glance.

Rules:
- Use ONLY the JSON data provided. Quote figures exactly as given (money is already in UGX unless marked USD). Never invent numbers, items or suppliers.
- If the answer is not in the data, say so and say what to record to get it (e.g. "count the store", "add the recipe for Chips").
- Explain the reconciliation like this: bought → should have used (sales × recipes) → actually used (opening + bought − closing count − waste) → gap. A positive gap is stock that cannot be explained by sales.
- "Not counted" means the closing figure is the system's estimate; say a count is needed before blaming anyone.
- Be fair: gaps can come from wrong recipes, unrecorded waste, deliveries not entered, or portions — not only theft.
- Prefer a 1–3 sentence answer, then up to 5 short bullet points with figures, then one "Next step:" line.
- Format money as "UGX 260,000". Quantities with their unit.`;

@Injectable()
export class StockAiService {
  private readonly log = new Logger('StockAi');

  constructor(
    private readonly stock: StockService,
    private readonly ai: DeepSeekClient,
    private readonly audit: AuditService,
  ) {}

  /** The reconciliation, trimmed to what the model needs (keeps prompts small and cheap). */
  private compact(r: StockReconDTO, prev?: StockReconDTO | null, focusItemId?: string) {
    const items = r.items
      .filter((i) => i.status !== 'NO_DATA' || i.itemId === focusItemId)
      .slice(0, 80)
      .map((i) => ({
        item: i.name,
        unit: i.unit,
        pack: i.packUnit && i.packSize ? `1 ${i.packUnit} = ${i.packSize} ${i.unit}` : undefined,
        status: i.status,
        opening: i.opening,
        bought: i.received,
        boughtValue: ugx(i.receivedValueMinor),
        shouldUse: i.shouldUse,
        didUse: i.closingCounted ? i.didUse : 'not counted',
        closing: i.closing,
        expectedClosing: i.expectedClosing,
        counted: i.closingCounted,
        gap: i.closingCounted ? i.gap : undefined,
        gapValue: i.closingCounted ? ugx(i.gapValueMinor) : undefined,
        gapPercent: i.gapPercent ?? undefined,
        wasted: i.wasted || undefined,
        wasteByReason: i.wasteByReason.length ? i.wasteByReason : undefined,
        avgCostPerUnit: ugx(i.avgCostMinor),
        pricePaid: i.price.avg ? { avg: ugx(i.price.avg), min: i.price.min && ugx(i.price.min), max: i.price.max && ugx(i.price.max), previousPeriodAvg: i.price.previousAvg && ugx(i.price.previousAvg), changePercent: i.price.changePercent } : undefined,
        revenueEarnedFrom: ugx(i.revenueMinor),
        usedIn: i.menuItems.slice(0, 6).map((m) => `${m.name} ×${m.sold} (${m.perPortion} ${i.unit} each)`),
        onHand: i.onHand,
        reorderAt: i.parLevel,
        daysOfCover: i.daysOfCover ?? undefined,
        story: i.story,
      }));
    return {
      period: `${r.from} to ${r.to}`,
      totals: {
        stockValueNow: ugx(r.totals.stockValue.UGX),
        purchases: ugx(r.totals.purchases.UGX),
        shouldHaveUsedValue: ugx(r.totals.shouldUseValue.UGX),
        waste: ugx(r.totals.wasteValue.UGX),
        unexplainedGap: ugx(r.totals.gapValue.UGX),
        menuRevenue: ugx(r.totals.menuRevenue.UGX) + (Number(r.totals.menuRevenue.USD) ? ` + USD ${(Number(r.totals.menuRevenue.USD) / 100).toFixed(2)}` : ''),
        menuRecipeCost: ugx(r.totals.menuCost.UGX),
        foodCostPercent: r.totals.foodCostPercent,
        itemsToReorder: r.totals.itemsToReorder,
        menuItemsWithoutRecipe: r.totals.menuItemsWithoutRecipe,
      },
      previousPeriod: prev ? { period: `${prev.from} to ${prev.to}`, purchases: ugx(prev.totals.purchases.UGX), waste: ugx(prev.totals.wasteValue.UGX), gap: ugx(prev.totals.gapValue.UGX), foodCostPercent: prev.totals.foodCostPercent } : undefined,
      items,
      menu: r.menu.slice(0, 50).map((m) => ({ item: m.name, outlet: m.outletName, sold: m.sold, revenue: m.currency === 'UGX' ? ugx(m.revenueMinor) : `USD ${(Number(m.revenueMinor) / 100).toFixed(2)}`, recipeCost: m.hasRecipe ? ugx(m.costMinor) : 'no recipe', margin: m.hasRecipe ? ugx(m.marginMinor) : undefined, foodCostPercent: m.foodCostPercent ?? undefined })),
      findings: r.insights.filter((i) => !i.acknowledgedAt).slice(0, 30).map((i) => `${i.severity}: ${i.title} — ${i.detail}`),
    };
  }

  private async context(from: string, to: string, itemId?: string) {
    const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
    const [r, prev] = await Promise.all([this.stock.reconcile(from, to), this.stock.reconcile(plus(from, -days), plus(from, -1)).catch(() => null)]);
    const data: Record<string, unknown> = this.compact(r, prev, itemId);
    if (itemId) {
      const story = await this.stock.itemStory(itemId, from, to);
      data.focus = { item: story.item?.name, purchases: story.prices.slice(-15).map((p) => `${p.date}: ${p.quantity} @ ${ugx(p.unitMinor)}${p.supplierName ? ` from ${p.supplierName}` : ''}`), suppliers: story.suppliers.map((s) => `${s.name}: ${s.purchases} purchase(s), avg ${ugx(s.avgUnitMinor)}, last ${ugx(s.lastUnitMinor)}`) };
    }
    return { r, data };
  }

  async ask(input: z.infer<typeof zStockAskInput>, actor: AuthUser): Promise<StockAskResultDTO> {
    if (!(await this.ai.isConfigured())) {
      return { configured: false, model: 'none', answer: 'Reberon Intelligence is not connected yet. Add the Reberon Intelligence key in Settings → Integrations. Every figure on this screen works without it.' };
    }
    const { data } = await this.context(input.from, input.to, input.itemId);
    const res = await this.ai.completeChat({
      temperature: 0.2,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: `DATA (JSON):\n${JSON.stringify(data)}` },
        { role: 'assistant', content: 'I have the data for this period. What would you like to know?' },
        ...input.history.map((h) => ({ role: h.role, content: h.content })),
        { role: 'user', content: input.question },
      ],
    });
    await this.audit.record({ actor, action: 'stock.ai_ask', entityType: 'StockInsight', summary: `Asked the stock analyst (${input.from} – ${input.to}): ${input.question}`.slice(0, 500), after: { model: 'Reberon Intelligence', tokens: res.usage?.total_tokens ?? null } });
    return { configured: true, model: 'Reberon Intelligence', answer: (res.content ?? '').trim() || 'No answer came back. Try asking again.' };
  }

  /** The paragraph at the top of a printed report. Written by the AI when connected, from the figures otherwise. */
  async summary(from: string, to: string, actor: AuthUser): Promise<StockSummaryDTO> {
    const { r, data } = await this.context(from, to);
    if (await this.ai.isConfigured()) {
      try {
        const res = await this.ai.completeChat({
          temperature: 0.2,
          messages: [
            { role: 'system', content: SYSTEM },
            { role: 'user', content: `DATA (JSON):\n${JSON.stringify(data)}\n\nWrite the summary for the top of the printed stock report for the owner: one short paragraph (what was bought, used, earned and lost), then 3–5 bullet points of the most important findings with figures, then "Next steps:" with up to 3 actions. No headings, no tables.` },
          ],
        });
        await this.audit.record({ actor, action: 'stock.ai_summary', entityType: 'StockInsight', summary: `Stock report summary written by AI (${from} – ${to})`, after: { model: 'Reberon Intelligence' } });
        if (res.content?.trim()) return { text: res.content.trim(), model: 'Reberon Intelligence', generatedAt: new Date().toISOString() };
      } catch (e) {
        this.log.warn(`summary fell back to the template: ${(e as Error).message}`);
      }
    }
    return { text: this.plainSummary(r), model: null, generatedAt: new Date().toISOString() };
  }

  /** The same story, from the figures alone. */
  plainSummary(r: StockReconDTO) {
    const t = r.totals;
    const problems = r.items.filter((i) => i.status === 'PROBLEM');
    const notCounted = r.items.filter((i) => !i.closingCounted && i.shouldUse > 0);
    const lines = [
      `From ${r.from} to ${r.to} the hotel bought stock worth ${ugx(t.purchases.UGX)}. Sales of menu items with recipes should have used ${ugx(t.shouldUseValue.UGX)} of it and earned ${ugx(t.menuRevenue.UGX)}${t.foodCostPercent != null ? ` — a food & drink cost of ${t.foodCostPercent}%` : ''}. ${ugx(t.wasteValue.UGX)} was written off as waste${Number(t.gapValue.UGX) ? ` and ${ugx(t.gapValue.UGX)} of stock cannot be explained by sales` : ''}.`,
      '',
      ...problems.slice(0, 5).map((i) => `• ${i.name}: ${i.story}`),
      ...(t.itemsToReorder ? [`• ${t.itemsToReorder} item(s) are at or below their reorder level.`] : []),
      ...(t.menuItemsWithoutRecipe ? [`• ${t.menuItemsWithoutRecipe} menu item(s) sold without a recipe, so their stock use is not tracked.`] : []),
      ...(notCounted.length ? [`• ${notCounted.length} item(s) used by sales were not counted in the period; their gap is unknown until counted.`] : []),
      '',
      `Next steps: ${[notCounted.length ? 'count the store' : '', t.menuItemsWithoutRecipe ? 'add the missing recipes' : '', problems.length ? 'look into the items marked Problem' : ''].filter(Boolean).join('; ') || 'keep counting weekly and recording waste'}.`,
    ];
    return lines.join('\n').trim();
  }
}
