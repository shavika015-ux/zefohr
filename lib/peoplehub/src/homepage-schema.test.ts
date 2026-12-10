import assert from 'node:assert/strict';
import { test } from 'node:test';
import { homepageSettingsSchema } from './homepage-schema';
import { normalizeHomepageDesign, resolveHomepageDesign, HOMEPAGE_DESIGNS } from '../../../artifacts/peoplehub/src/lib/homepage-designs';

test('only the Original homepage is available for selection', () => {
  assert.deepEqual(HOMEPAGE_DESIGNS.map(({ id }) => id), ['original']);
  for (const { id } of HOMEPAGE_DESIGNS) {
    assert(homepageSettingsSchema.safeParse({ activeVariant: id }).success);
    assert.equal(resolveHomepageDesign(id), id);
  }
  assert(!homepageSettingsSchema.safeParse({ activeVariant: 'alternate' }).success);
  assert(!homepageSettingsSchema.safeParse({ activeVariant: 'creative' }).success);
  assert(!homepageSettingsSchema.safeParse({}).success);
});

test('hidden homepage variants and preview links resolve to Original', () => {
  const saved = { activeVariant: 'alternate', otherSetting: 'retain me' };
  assert.equal(resolveHomepageDesign(saved.activeVariant, '?homePreview=creative'), 'original');
  assert.equal(resolveHomepageDesign(saved.activeVariant), 'original');
  assert.equal(saved.activeVariant, 'alternate');
  assert.equal(resolveHomepageDesign(saved.activeVariant, '?homePreview=unknown'), 'original');
  assert.equal(resolveHomepageDesign('creative', '?other=value'), 'original');
});

test('invalid legacy choices fall back safely and unrelated settings survive validation', () => {
  assert.equal(normalizeHomepageDesign(undefined), 'original');
  assert.equal(normalizeHomepageDesign('unknown'), 'original');
  assert.deepEqual(homepageSettingsSchema.parse({ activeVariant: 'original', otherSetting: 'retain me' }), { activeVariant: 'original', otherSetting: 'retain me' });
});
