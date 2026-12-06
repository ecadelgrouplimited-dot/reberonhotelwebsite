import { ImageResponse } from 'next/og';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** A branded share card for any page without its own photo: /og?title=…&sub=… (1200×630). */
export async function GET(req: Request) {
  const u = new URL(req.url);
  const title = (u.searchParams.get('title') ?? 'Reberon Hotel').slice(0, 90);
  const sub = (u.searchParams.get('sub') ?? 'Hotel in Kapchorwa, Eastern Uganda · Mount Elgon').slice(0, 120);
  let logo: string | null = null;
  try {
    logo = `data:image/png;base64,${(await readFile(join(process.cwd(), 'public/brand/logo-horizontal-dark.png'))).toString('base64')}`;
  } catch {
    logo = null;
  }
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '64px 72px', background: 'linear-gradient(135deg,#1A1E43 0%,#10132E 100%)', color: '#fff', borderBottom: '10px solid #D76E1B' }}>
        {logo ? <img src={logo} width={420} height={106} alt="" /> : <div style={{ fontSize: 44, letterSpacing: 2 }}>Reberon Hotel</div>}
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: title.length > 44 ? 62 : 78, lineHeight: 1.1, fontWeight: 700 }}>{title}</div>
          <div style={{ marginTop: 22, fontSize: 32, color: '#E9B07A' }}>{sub}</div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 26, color: '#C9CCE0' }}>
          <span>reberonhotel.com</span>
          <span>Kapchorwa · Mount Elgon · Eastern Uganda</span>
        </div>
      </div>
    ),
    { width: 1200, height: 630, headers: { 'cache-control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400' } },
  );
}
