import {
  Baby, Beef, Beer, CakeSlice, ChefHat, Citrus, Coffee, CupSoda, Drumstick, Egg, Fish, Flame, GlassWater, Hamburger,
  IceCreamCone, Leaf, Martini, Milk, Pizza, Salad, Sandwich, Soup, Sparkles, Utensils, Wine, type LucideIcon,
} from 'lucide-react';
import type { GuestMenuIcon } from '@reberon/contracts';

export const MENU_ICONS: Record<GuestMenuIcon, LucideIcon> = {
  utensils: Utensils, egg: Egg, soup: Soup, salad: Salad, drumstick: Drumstick, beef: Beef, fish: Fish, flame: Flame,
  pizza: Pizza, sandwich: Sandwich, burger: Hamburger, chef: ChefHat, baby: Baby, cake: CakeSlice, icecream: IceCreamCone,
  coffee: Coffee, tea: Coffee, cup: CupSoda, juice: Citrus, milk: Milk, soda: CupSoda, beer: Beer, wine: Wine,
  martini: Martini, whiskey: GlassWater, leaf: Leaf, sparkles: Sparkles,
};

export function MenuIcon({ name, className }: { name: GuestMenuIcon | null | undefined; className?: string }) {
  const Icon = (name && MENU_ICONS[name]) || Utensils;
  return <Icon className={className} aria-hidden />;
}
