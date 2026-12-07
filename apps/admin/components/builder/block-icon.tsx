import {
  AlignLeft, BedDouble, Briefcase, CalendarDays, Cookie, BookOpen, Building, CircleHelp, CloudSun, Gift, Hammer, Hash, Images, ListChecks, ListPlus, Map, MapPin, Megaphone, MessageSquare,
  Film, LayoutGrid, MessageCircleHeart, Milestone, Mountain, Phone, Play, Quote, Rotate3d, Route, SeparatorHorizontal, Sparkles, Star, type LucideIcon,
} from 'lucide-react';

const I: Record<string, LucideIcon> = {
  mountain: Mountain, 'book-open': BookOpen, hash: Hash, 'bed-double': BedDouble, sparkles: Sparkles, building: Building, images: Images, hammer: Hammer,
  map: Map, route: Route, 'cloud-sun': CloudSun, quote: Quote, 'circle-help': CircleHelp, 'map-pin': MapPin, phone: Phone, 'message-square': MessageSquare,
  'list-plus': ListPlus, megaphone: Megaphone, 'list-checks': ListChecks, 'align-left': AlignLeft, 'separator-horizontal': SeparatorHorizontal, gift: Gift, 'rotate-3d': Rotate3d, 'message-circle-heart': MessageCircleHeart, star: Star,
  'layout-grid': LayoutGrid, play: Play, calendar: CalendarDays, briefcase: Briefcase, cookie: Cookie, film: Film, milestone: Milestone,
};

export function BlockIcon({ name, className }: { name: string; className?: string }) {
  const C = I[name] ?? Sparkles;
  return <C className={className} strokeWidth={1.6} />;
}
