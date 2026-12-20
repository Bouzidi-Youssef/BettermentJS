import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateButton,
  validateAction,
  validateEmbedDefinition,
} from '../../src/features/embed-builder/domain/embed-definition.js';
import { ValidationError } from '../../src/shared/errors.js';

test('validateButton enforces style and customId/url rules', () => {
  assert.throws(() => validateButton({ label: 'L', style: 'primary' }), ValidationError);
  assert.throws(() => validateButton({ label: 'L', style: 'link', customId: 'x' }), ValidationError);
  assert.throws(() => validateButton({ label: 'L', style: 'link' }), ValidationError);
  validateButton({ label: 'L', style: 'link', url: 'https://x' });
  validateButton({ label: 'L', style: 'primary', customId: 'c1' });
});

test('validateButton rejects duplicate customIds', () => {
  const seen = new Set();
  validateButton({ label: 'A', style: 'primary', customId: 'c1' }, { existingCustomIds: seen });
  seen.add('c1');
  assert.throws(() => validateButton({ label: 'B', style: 'primary', customId: 'c1' }, { existingCustomIds: seen }), ValidationError);
});

test('validateAction enforces the union', () => {
  validateAction({ type: 'roles', operation: 'add', roleIds: ['1'] });
  validateAction({ type: 'sendEmbeds', embedNames: ['A'], ephemeral: true });
  validateAction({ type: 'editEmbed', embedName: 'A' });
  assert.throws(() => validateAction({ type: 'bogus' }), ValidationError);
  assert.throws(() => validateAction({ type: 'roles', operation: 'bogus', roleIds: [] }), ValidationError);
});

test('validateEmbedDefinition enforces limits', () => {
  const base = { name: 'A', config: { title: 'T', description: 'D', color: null, fields: [] }, buttons: [] };
  validateEmbedDefinition(base);
  const manyFields = { ...base, config: { ...base.config, fields: Array.from({ length: 26 }, (_, i) => ({ name: `f${i}`, value: 'v', inline: false })) } };
  assert.throws(() => validateEmbedDefinition(manyFields), ValidationError);
  const manyButtons = { ...base, buttons: Array.from({ length: 26 }, (_, i) => ({ label: `b${i}`, style: 'primary', customId: `c${i}` })) };
  assert.throws(() => validateEmbedDefinition(manyButtons), ValidationError);
  const badButton = { ...base, buttons: [{ label: 'b', style: 'primary' }] };
  assert.throws(() => validateEmbedDefinition(badButton), ValidationError);
});
