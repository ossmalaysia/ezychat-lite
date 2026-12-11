import { describe, expect, it } from 'vitest';
import { personBody, toPerson, updateMask } from '../src/connectors/google-contacts/people.js';
import {
  newContact,
  personDigits,
  phoneDigits,
  phoneIndex,
  CLEARED,
  planFill,
  planPush,
  untouchedFilled,
  type Profile,
} from '../src/connectors/google-contacts/rules.js';

const blank: Profile = { name: null, company: null, email: null, address: null };
const google = { name: 'Aisyah', company: 'Kedai A', email: null, address: null };
const nameOnly = { ...google, company: null };

describe('Google Contacts rules', () => {
  it('reads a number from Google canonical form, else the typed number with the default country', () => {
    expect(phoneDigits({ canonical: '60123456789', value: 'x' }, '60')).toBe('60123456789');
    expect(phoneDigits({ canonical: null, value: '012-888 1234' }, '60')).toBe('60128881234');
    expect(phoneDigits({ canonical: null, value: '+65 9123 4567' }, '60')).toBe('6591234567');
    expect(phoneDigits({ canonical: '0', value: 'not a number' }, '60')).toBeNull();
    expect(
      personDigits(
        {
          phones: [
            { canonical: '60123456789', value: '' },
            { canonical: null, value: '0123456789' },
          ],
        },
        '60',
      ),
    ).toEqual(['60123456789']);
  });

  it('matches a number to one contact only; a shared number is ambiguous', () => {
    const { byPhone, ambiguous } = phoneIndex([
      { resourceName: 'people/a', digits: ['601'] },
      { resourceName: 'people/b', digits: ['602', '603'] },
      { resourceName: 'people/c', digits: ['603'] },
    ]);
    expect(byPhone.get('601')).toBe('people/a');
    expect(byPhone.get('602')).toBe('people/b');
    expect(byPhone.has('603')).toBe(false);
    expect([...ambiguous]).toEqual(['603']);
  });

  it('fills only empty Customer details and remembers what came from Google', () => {
    const plan = planFill({ ...blank, company: 'Own Co' }, {}, google);
    expect(plan.set).toEqual({ name: 'Aisyah' });
    expect(plan.filled).toEqual({ name: 'Aisyah' });
  });

  it('follows a change in Google only while nobody changed the value here', () => {
    // Unchanged here: Google's new value replaces its old one.
    expect(
      planFill({ ...blank, name: 'Aisyah' }, { name: 'Aisyah' }, { ...nameOnly, name: 'Aisyah R' }),
    ).toEqual({ set: { name: 'Aisyah R' }, filled: { name: 'Aisyah R' } });
    // A teammate changed it: theirs from now on.
    expect(
      planFill(
        { ...blank, name: 'Puan Aisyah' },
        { name: 'Aisyah' },
        { ...nameOnly, name: 'Aisyah R' },
      ),
    ).toEqual({ set: {}, filled: {} });
    // Same value in Google: nothing to write.
    expect(planFill({ ...blank, name: 'Aisyah' }, { name: 'Aisyah' }, nameOnly).set).toEqual({});
    // Empty in Google: nothing to write.
    expect(planFill(blank, {}, { ...blank, name: '  ' }).set).toEqual({});
  });

  it('never fills again a value a teammate cleared, until they type their own', () => {
    // Cleared here: marked, and Google's value is not written back.
    const cleared = planFill(blank, { email: 'old@x.com' }, { ...blank, email: 'old@x.com' });
    expect(cleared).toEqual({ set: {}, filled: { email: CLEARED } });
    // Next run: still cleared, even when Google changes it.
    expect(planFill(blank, cleared.filled, { ...blank, email: 'new@x.com' })).toEqual({
      set: {},
      filled: { email: CLEARED },
    });
    // A value the teammate typed is theirs: the mark goes, Google never writes it.
    expect(
      planFill({ ...blank, email: 'me@x.com' }, cleared.filled, { ...blank, email: 'new@x.com' }),
    ).toEqual({ set: {}, filled: {} });
    // Disconnect does not count a cleared mark as a Google value.
    expect(untouchedFilled(blank, { email: CLEARED })).toEqual([]);
  });

  it('fills only empty Google fields; a new contact gets the WhatsApp name when unnamed', () => {
    expect(planPush({ ...blank, name: 'X', email: 'x@y.com' }, { ...google })).toEqual({
      email: 'x@y.com',
    });
    expect(newContact({ ...blank, company: ' Co ' }, ' Wa Name ')).toEqual({
      company: 'Co',
      name: 'Wa Name',
    });
    expect(newContact({ ...blank, name: 'Team name' }, 'Wa')).toEqual({ name: 'Team name' });
    expect(newContact(blank, null)).toEqual({});
  });

  it('on disconnect clears only values Google filled that nobody changed', () => {
    expect(
      untouchedFilled(
        { ...blank, name: 'Aisyah', company: 'Changed' },
        { name: 'Aisyah', company: 'Kedai A' },
      ),
    ).toEqual(['name']);
  });
});

describe('People API mapping', () => {
  it('reads a person, preferring primary values, and refuses a bad resource name', () => {
    const p = toPerson({
      resourceName: 'people/c1',
      etag: 'e1',
      names: [{ displayName: 'Other' }, { displayName: 'Main', metadata: { primary: true } }],
      organizations: [{ name: 'Co' }],
      emailAddresses: [{ value: 'a@b.c' }],
      addresses: [{ formattedValue: 'KL' }],
      phoneNumbers: [{ value: '012-345 6789', canonicalForm: '+60123456789' }, { value: '' }, {}],
      metadata: {},
    })!;
    expect(p).toMatchObject({
      resourceName: 'people/c1',
      etag: 'e1',
      name: 'Main',
      company: 'Co',
      email: 'a@b.c',
      address: 'KL',
      deleted: false,
    });
    expect(p.phones).toEqual([{ canonical: '60123456789', value: '012-345 6789' }]);
    expect(toPerson({ resourceName: '../x' })).toBeNull();
    expect(toPerson({ resourceName: 'people/c2', metadata: { deleted: true } })?.deleted).toBe(
      true,
    );
  });

  it('writes only the fields given, with the number in international form', () => {
    expect(personBody({ name: 'A', company: null, email: 'e@x.y' }, '60123')).toEqual({
      names: [{ unstructuredName: 'A' }],
      emailAddresses: [{ value: 'e@x.y' }],
      phoneNumbers: [{ value: '+60123' }],
    });
    expect(personBody({ address: 'KL', company: 'C' })).toEqual({
      addresses: [{ formattedValue: 'KL' }],
      organizations: [{ name: 'C' }],
    });
    expect(updateMask(['name', 'company', 'email', 'address'])).toBe(
      'names,organizations,emailAddresses,addresses',
    );
  });
});
