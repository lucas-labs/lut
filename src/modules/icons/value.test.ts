import { describe, expect, it } from 'vitest';
import { singleEmoji } from './emoji';
import { isIconValue } from './value';

describe('singleEmoji', () => {
  it.each([
    ['🚀', '🚀'],
    ['👨‍💻', '👨‍💻'],
    ['🇦🇷', '🇦🇷'],
    ['1️⃣', '1️⃣'],
    ['👍🏽', '👍🏽'],
    ['🛠', '🛠️'],
    [' ☁️ ', '☁️'],
  ])('reads %j as %j', (text, emoji) => {
    expect(singleEmoji(text)).toBe(emoji);
  });

  it.each(['', ' ', 'a', '1', 'ab', '🚀🚀', '🚀 a', '#'])('reads %j as no emoji', (text) => {
    expect(singleEmoji(text)).toBeNull();
  });
});

describe('isIconValue', () => {
  it.each([
    'rocket',
    'shell-pwsh',
    'emoji:🚀',
    'emoji:👨‍💻',
    'image:0123456789abcdef0123456789abcdef.png',
  ])('keeps %j', (value) => {
    expect(isIconValue(value)).toBe(true);
  });

  it.each([
    '',
    'Rocket',
    'emoji:',
    'emoji:rocket',
    'emoji:🚀🚀',
    'image:',
    'image:../lut-spaces.json',
    'image:0123456789abcdef0123456789abcdef.exe',
    3,
    null,
  ])('drops %j', (value) => {
    expect(isIconValue(value)).toBe(false);
  });
});
