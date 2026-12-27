import { getPostPicture } from '@gitroom/helpers/utils/post.picture';

const media = (...items: any[]) => JSON.stringify(items);

describe('getPostPicture', () => {
  it.each([
    ['the first image', media({ path: '/a.png' }, { path: '/b.png' }), '/a.png'],
    ['a video by its thumbnail', media({ path: '/a.mp4', thumbnail: '/t.jpg' }), '/t.jpg'],
    ['the image after a plain video', media({ path: '/a.mp4' }, { path: '/b.png' }), '/b.png'],
    ['nothing for a plain video', media({ path: '/a.mp4', thumbnail: null }), null],
    ['nothing for a video from an iPhone', media({ path: '/a.MOV' }), null],
    ['nothing without media', '[]', null],
    ['nothing for an empty column', null, null],
    ['nothing for a broken row', '{oops', null],
    ['nothing for a row that is not a list', '5', null],
  ])('%s', (_name, value, expected) => {
    expect(getPostPicture(value)).toBe(expected);
  });
});
