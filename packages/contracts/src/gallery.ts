import { z } from 'zod';
import type { LText } from './text.js';
import type { MediaRef } from './dto.js';
import { zLText } from './localized.js';

/** The words at the top of the public Gallery (Settings keys gallery.*, edited in the House). */
export interface GalleryTextDTO {
  eyebrow: LText;
  heading: LText;
  intro: LText;
}

export interface GalleryAlbumDTO {
  id: string;
  slug: string;
  title: LText;
  blurb: LText | null;
  count: number;
}

export interface GalleryItemDTO {
  id: string;
  media: MediaRef;
  /** Words chosen for the gallery; else the library caption */
  caption: LText | null;
  albumId: string | null;
  featured: boolean;
}

export interface GalleryDTO {
  text: GalleryTextDTO;
  albums: GalleryAlbumDTO[];
  items: GalleryItemDTO[];
  updatedAt: string | null;
}

/** What the House sees: hidden photos too, and which are still being processed. */
export interface AdminGalleryItemDTO extends GalleryItemDTO {
  order: number;
  isVisible: boolean;
  ready: boolean;
}
export interface AdminGalleryAlbumDTO extends GalleryAlbumDTO {
  order: number;
  isVisible: boolean;
}
export interface AdminGalleryDTO {
  text: GalleryTextDTO;
  albums: AdminGalleryAlbumDTO[];
  items: AdminGalleryItemDTO[];
}

export const zGalleryAddInput = z.object({
  mediaIds: z.array(z.string().uuid()).min(1).max(300),
  albumId: z.string().uuid().nullable().optional(),
});

export const zGalleryItemInput = z.object({
  caption: zLText.nullable().optional(),
  albumId: z.string().uuid().nullable().optional(),
  featured: z.boolean().optional(),
  isVisible: z.boolean().optional(),
});

/** Several photos at once: move to an album, show/hide, feature, or take out of the gallery. */
export const zGalleryBulkInput = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
  albumId: z.string().uuid().nullable().optional(),
  isVisible: z.boolean().optional(),
  featured: z.boolean().optional(),
  remove: z.boolean().optional(),
});

/** Bring photographs in from the Media library in one go (never the same photograph twice). */
export const zGalleryImportInput = z.object({
  albumId: z.string().uuid().nullable().optional(),
  /** Architectural drawings and placeholders are left out unless asked for */
  includeDrawings: z.boolean().optional(),
});
export interface GalleryLibraryDTO {
  real: number;
  drawings: number;
}

export const zGalleryAlbumInput = z.object({
  title: zLText,
  blurb: zLText.nullable().optional(),
  isVisible: z.boolean().optional(),
});

export const zGalleryTextInput = z.object({
  eyebrow: zLText,
  heading: zLText,
  intro: zLText,
});

export const GALLERY_TEXT_DEFAULT: GalleryTextDTO = {
  eyebrow: { en: 'Gallery' },
  heading: { en: 'The house, in light' },
  intro: { en: 'Rooms, terraces, the restaurant and the mountain beyond them: photographs taken here, at Reberon Hotel in Kapchorwa.' },
};
