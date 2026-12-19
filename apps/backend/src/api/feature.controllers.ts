import { Type } from '@nestjs/common';
import {
  EnabledFeatures,
  enabledFeatures,
} from '@gitroom/helpers/utils/feature.flags';
import { PublicIntegrationsController } from '@gitroom/backend/public-api/routes/v1/public.integrations.controller';
import {
  OAuthAuthorizedController,
  OAuthController,
} from '@gitroom/backend/api/routes/oauth.controller';
import { OAuthAppController } from '@gitroom/backend/api/routes/oauth-app.controller';
import { ApprovedAppsController } from '@gitroom/backend/api/routes/approved-apps.controller';
import { EnterpriseController } from '@gitroom/backend/api/routes/enterprise.controller';
import { WebhookController } from '@gitroom/backend/api/routes/webhooks.controller';
import { ClippingController } from '@gitroom/backend/api/routes/clipping.controller';
import { ClippingWidgetController } from '@gitroom/backend/api/routes/clipping.widget.controller';

// Controllers that exist only for a switchable feature. Leaving one out of a
// module unmounts its routes, so a direct call gets a 404.
export const featureControllers: Partial<
  Record<keyof EnabledFeatures, Type[]>
> = {
  publicApi: [
    PublicIntegrationsController,
    OAuthController,
    OAuthAuthorizedController,
    OAuthAppController,
    ApprovedAppsController,
    EnterpriseController,
  ],
  webhooks: [WebhookController],
  clipping: [ClippingController, ClippingWidgetController],
};

export const withoutDisabledFeatures = <T>(
  controllers: T[],
  features: EnabledFeatures = enabledFeatures(),
  groups: Partial<Record<keyof EnabledFeatures, unknown[]>> = featureControllers
): T[] => {
  const disabled = new Set(
    Object.entries(groups)
      .filter(([feature]) => !features[feature as keyof EnabledFeatures])
      .flatMap(([, list]) => list)
  );
  return controllers.filter((controller) => !disabled.has(controller));
};
