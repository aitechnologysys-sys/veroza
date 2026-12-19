import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { RequireFeature } from '@gitroom/backend/services/auth/feature.guard';

const guardFor = (isEnabled: () => boolean) => {
  class Routes {
    @RequireFeature(isEnabled)
    handler() {
      return 'ok';
    }
  }
  const [Guard] = Reflect.getMetadata(GUARDS_METADATA, Routes.prototype.handler);
  return new Guard();
};

describe('RequireFeature', () => {
  it('answers 404 while the feature is off', () => {
    expect(() => guardFor(() => false).canActivate()).toThrow(NotFoundException);
  });

  it('lets the request through while the feature is on', () => {
    expect(guardFor(() => true).canActivate()).toBe(true);
  });

  it('reads the flag on every request, not once at startup', () => {
    let on = false;
    const guard = guardFor(() => on);

    expect(() => guard.canActivate()).toThrow(NotFoundException);
    on = true;
    expect(guard.canActivate()).toBe(true);
  });
});
