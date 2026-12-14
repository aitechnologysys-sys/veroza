/**
 * Patch id for the repeat-post check (docs/automation-feature-flags.md).
 *
 * Every post workflow version asks the isRepeatPostEnabled activity before it
 * starts the next occurrence of a repeating post, and skips it while
 * POSTARYX_ENABLE_REPEAT_POSTS is off. The check sits behind
 * patched(REPEAT_POST_FLAG): a history recorded before it existed replays as
 * it ran (the child it started stays started), while every workflow reaching
 * that point from now on asks the activity first.
 */
export const REPEAT_POST_FLAG = 'repeat-post-flag';
