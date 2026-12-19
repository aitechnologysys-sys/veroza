import {
  CanActivate,
  Injectable,
  NotFoundException,
  Type,
  UseGuards,
} from '@nestjs/common';

// A route that belongs to a switched-off feature answers 404, as if it didn't
// exist (a caller without a session still gets AuthMiddleware's 401 first).
export const RequireFeature = (isEnabled: () => boolean) => {
  @Injectable()
  class FeatureGuard implements CanActivate {
    canActivate() {
      if (!isEnabled()) {
        throw new NotFoundException();
      }
      return true;
    }
  }
  return UseGuards(FeatureGuard as Type<CanActivate>);
};
