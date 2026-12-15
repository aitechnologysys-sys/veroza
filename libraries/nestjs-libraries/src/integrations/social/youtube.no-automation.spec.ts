// We tell Google that YouTube is never automated. Plugs (auto-repost,
// auto-comment) run on their own after a post publishes, so YouTube must never
// gain one.
import 'reflect-metadata';
import { YoutubeProvider } from '@gitroom/nestjs-libraries/integrations/social/youtube.provider';

describe('YouTube automation', () => {
  it('YouTube provider exposes no plugs', () => {
    expect(Reflect.getMetadata('custom:plug', YoutubeProvider.prototype)).toBeUndefined();
    expect(Reflect.getMetadata('custom:internal_plug', YoutubeProvider.prototype)).toBeUndefined();
  });
});
