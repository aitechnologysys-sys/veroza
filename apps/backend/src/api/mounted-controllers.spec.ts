// Guard for the YouTube verification promise: outside of the post editor
// nothing may publish. Pins which controllers the API mounts and every route a
// caller can reach without logging in, so an upstream merge that adds either
// fails here. The module is read as text: importing it loads the whole app and
// is too slow for a unit test (see database.module.spec.ts).
import 'reflect-metadata';
import { readFileSync } from 'fs';
import { join } from 'path';
// Pulled in through the controllers' imports; its jsdom ships ESM Jest can't load.
jest.mock('isomorphic-dompurify', () => ({
  __esModule: true,
  default: { sanitize: (html: string) => html, addHook: () => undefined },
}));

const apiModule = readFileSync(join(__dirname, 'api.module.ts'), 'utf8');

const namesIn = (block: string) =>
  block
    .split('\n')
    .filter((line) => !line.trim().startsWith('//'))
    .join('\n')
    .match(/\b[A-Z][A-Za-z0-9]+Controller\b/g) || [];

const between = (start: string, end: string) =>
  apiModule.slice(apiModule.indexOf(start), apiModule.indexOf(end, apiModule.indexOf(start)));

const AUTHENTICATED_TODAY = [
  'UsersController',
  'AnalyticsController',
  'IntegrationsController',
  'SettingsController',
  'PostsController',
  'MediaController',
  'ClippingController',
  'BillingController',
  'NotificationsController',
  'CopilotController',
  'WebhookController',
  'SignatureController',
  'AutopostController',
  'SetsController',
  'ThirdPartyController',
  'OAuthAppController',
  'ApprovedAppsController',
  'OAuthAuthorizedController',
  'AnnouncementsController',
  'AdminController',
];

const UNAUTHENTICATED_TODAY = [
  'RootController',
  'PaymentController',
  'StripeController',
  'PolarController',
  'AuthController',
  'PublicController',
  'MonitorController',
  'EnterpriseController',
  'NoAuthIntegrationsController',
  'MetaController',
  'OAuthController',
  'MediaWidgetController',
  'ClippingWidgetController',
];

describe('controllers the API mounts', () => {
  it('logged-in controllers are the known list', () => {
    const block = between('const authenticatedController = [', '];');
    expect(namesIn(block).sort()).toEqual([...AUTHENTICATED_TODAY].sort());
  });

  it('controllers reachable without the session middleware are the known list', () => {
    const block = between(': [\n        RootController,\n        PaymentController', '...authenticatedController');
    expect(namesIn(block).sort()).toEqual([...UNAUTHENTICATED_TODAY].sort());
  });
});

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'ALL', 'OPTIONS', 'HEAD', 'SEARCH'];
const NO_LOGIN_FILES: Record<string, string> = {
  RootController: 'root.controller',
  AuthController: 'auth.controller',
  PublicController: 'public.controller',
  MonitorController: 'monitor.controller',
  NoAuthIntegrationsController: 'no.auth.integrations.controller',
  MetaController: 'meta.controller',
  PaymentController: 'payment.controller',
  StripeController: 'stripe.controller',
  PolarController: 'polar.controller',
};

const routesOf = (name: string, file: string) => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const controller = require(`@gitroom/backend/api/routes/${file}`)[name];
  const base = Reflect.getMetadata('path', controller);
  return Object.getOwnPropertyNames(controller.prototype).flatMap((key) => {
    const handler = controller.prototype[key];
    const path = key === 'constructor' ? undefined : Reflect.getMetadata('path', handler);
    const method = Reflect.getMetadata('method', handler);
    if (path === undefined || method === undefined) {
      return [];
    }
    return [`${METHODS[method]} ${`/${base}/${path}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1')}`];
  });
};

describe('routes anyone can call without logging in', () => {
  it('none of them is a new way to create or publish a post', () => {
    const routes = Object.entries(NO_LOGIN_FILES).flatMap(([name, file]) => routesOf(name, file));

    expect(routes.sort()).toEqual([
      'GET /',
      'GET /auth/can-register',
      'GET /auth/farcaster/signer',
      'GET /auth/oauth-mobile-callback',
      'GET /auth/oauth/:provider',
      'GET /integrations',
      'GET /meta/data-deletion/status/:code',
      'GET /monitor/queue/:name',
      'GET /public/founding-seats',
      'GET /public/posts/:id',
      'GET /public/posts/:id/comments',
      'GET /public/stream',
      'POST /auth/activate',
      'POST /auth/farcaster/signer',
      'POST /auth/forgot',
      'POST /auth/forgot-return',
      'POST /auth/login',
      'POST /auth/oauth/:provider/exists',
      'POST /auth/oauth/:provider/redirect',
      'POST /auth/register',
      'POST /auth/resend-activation',
      'POST /integrations/extension-refresh',
      'POST /integrations/public/provider/:id/connect',
      'POST /integrations/social-connect/:integration',
      'POST /meta/:app/data-deletion',
      'POST /meta/:app/deauthorize',
      'POST /payment-webhook,/api/payment-webhook',
      'POST /payment/:provider',
      // writes to the shared inspiration list only, never to a channel (D13)
      'POST /public/agent',
      'POST /public/modify-subscription',
      'POST /public/posts/:id/comments',
      'POST /public/t',
      'POST /stripe',
    ]);
  }, 30000);
});
