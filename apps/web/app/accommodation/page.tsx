import { CmsPage, cmsMetadata } from '@/lib/cms-page';

export const revalidate = 60;
export const generateMetadata = () => cmsMetadata('accommodation');

export default function Page() {
  return <CmsPage slug="accommodation" />;
}
