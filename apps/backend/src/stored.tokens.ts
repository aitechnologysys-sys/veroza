import { runStoredTokens } from '@gitroom/nestjs-libraries/encryption/stored.tokens';

// Run by hand on the server, see docs/token-encryption.md.
runStoredTokens(process.argv.slice(2)).then(
  (complete) => process.exit(complete ? 0 : 1),
  (error) => {
    console.error(error.message);
    process.exit(1);
  }
);
