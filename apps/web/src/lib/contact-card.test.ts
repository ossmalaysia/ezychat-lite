import { describe, expect, it } from 'vitest';
import { chatPhone, contactNames, parseContactCard } from './contact-card';

describe('contact card text', () => {
  it('gives each contact its name and numbers', () => {
    expect(
      parseContactCard('Khairi IT\n+60 12-345 6789\n\nAina\n+60199998888\n+65 8123 4567'),
    ).toEqual([
      { name: 'Khairi IT', phones: ['+60 12-345 6789'] },
      { name: 'Aina', phones: ['+60199998888', '+65 8123 4567'] },
    ]);
    expect(parseContactCard('Office\nnot a number\n12')).toEqual([{ name: 'Office', phones: [] }]);
    expect(parseContactCard('')).toEqual([]);
    expect(parseContactCard(null)).toEqual([]);
    expect(contactNames('Khairi IT\n+60123\n\nAina')).toBe('Khairi IT, Aina');
  });
  it('starts a chat only with a full number', () => {
    expect(chatPhone('+60 12-345 6789')).toBe('+60123456789');
    expect(chatPhone('(03) 1234')).toBeNull();
    expect(chatPhone('+1234567890123456')).toBeNull();
  });
});
