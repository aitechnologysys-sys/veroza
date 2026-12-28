// The orchestrator, the API and the public API all import DatabaseModule. If a
// billing service gains a dependency that isn't provided there, the
// orchestrator can't boot and no post publishes — so every constructor
// dependency of these services must be in the module's providers. The module
// is read as text: importing it loads the whole app and is too slow for a
// unit test.
import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
import { StripeService } from '@gitroom/nestjs-libraries/services/stripe.service';
import { FoundingSeatService } from '@gitroom/nestjs-libraries/database/prisma/founding-seats/founding.seat.service';
import { FoundingSeatRepository } from '@gitroom/nestjs-libraries/database/prisma/founding-seats/founding.seat.repository';
import { FoundingOfferService } from '@gitroom/nestjs-libraries/services/founding.offer.service';
import { InfluencerService } from '@gitroom/nestjs-libraries/database/prisma/influencers/influencer.service';
import { InfluencerRewardService } from '@gitroom/nestjs-libraries/services/influencer.reward.service';
import { InfluencerRepository } from '@gitroom/nestjs-libraries/database/prisma/influencers/influencer.repository';

const source = readFileSync(join(__dirname, 'database.module.ts'), 'utf8');
const providersBlock = source
  .slice(source.indexOf('providers: ['), source.indexOf('get exports()'))
  .split('\n')
  .filter((line) => !line.trim().startsWith('//'))
  .join('\n');
const provided = new Set(providersBlock.match(/\b[A-Z][A-Za-z0-9]+\b/g));

describe('DatabaseModule wiring', () => {
  it.each([StripeService, FoundingSeatService, FoundingSeatRepository, FoundingOfferService, InfluencerService, InfluencerRepository, InfluencerRewardService])(
    'provides %p and everything it needs',
    (service) => {
      expect(provided.has(service.name)).toBe(true);
      const deps: { name: string }[] = Reflect.getMetadata('design:paramtypes', service) || [];
      expect(deps.length).toBeGreaterThan(0);
      for (const dep of deps) {
        expect([dep.name, provided.has(dep.name)]).toEqual([dep.name, true]);
      }
    }
  );
});
