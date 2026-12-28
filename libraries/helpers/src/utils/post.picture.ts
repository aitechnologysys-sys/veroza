import { hasExtension } from '@gitroom/helpers/utils/has.extension';

const VIDEOS = ['mp4', 'mov', 'webm', 'mpeg', 'mpg', 'm4v'];

type SavedMedia = { path?: string; thumbnail?: string };

const parse = (media?: string | null): SavedMedia[] => {
  try {
    const items = JSON.parse(media || '[]');
    return Array.isArray(items) ? items : [];
  } catch (err) {
    return [];
  }
};

// The one picture a small card shows for a post, from its saved media (JSON).
// A video only has one when it has a thumbnail.
export const getPostPicture = (media?: string | null): string | null => {
  for (const item of parse(media)) {
    if (item?.thumbnail) {
      return item.thumbnail;
    }
    if (item?.path && !VIDEOS.some((type) => hasExtension(item.path, type))) {
      return item.path;
    }
  }
  return null;
};
