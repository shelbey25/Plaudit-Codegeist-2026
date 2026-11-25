import { describe, expect, it } from 'vitest';
import { buildWindowJql } from '../../src/integrations/jira/jql';
import { changeItemSchema, jiraIssueSchema } from '../../src/integrations/jira/schemas';
import { parseJiraTimestamp } from '../../src/integrations/jira/timestamps';

describe('parseJiraTimestamp', () => {
  it.each([
    ['offset without a colon', '2021-01-20T15:58:12.797+1100', '2021-01-20T04:58:12.797Z'],
    ['offset with a colon', '2021-01-20T15:58:12.797+11:00', '2021-01-20T04:58:12.797Z'],
    ['negative offset', '2021-01-20T01:00:00.000-0530', '2021-01-20T06:30:00.000Z'],
    ['UTC', '2021-01-20T04:58:12.797Z', '2021-01-20T04:58:12.797Z'],
    ['epoch seconds, as in the official bulk changelog example', 1492070429, '2017-04-13T08:00:29.000Z'],
    ['epoch milliseconds', 1492070429000, '2017-04-13T08:00:29.000Z'],
    ['numeric string', '1492070429000', '2017-04-13T08:00:29.000Z'],
  ])('reads %s', (_name, input, expected) => {
    expect(parseJiraTimestamp(input)).toBe(expected);
  });

  it.each([null, undefined, '', '   ', 'yesterday', {}, Number.NaN, Number.POSITIVE_INFINITY, 0, -5])(
    'returns null for %s instead of inventing a time',
    (input) => {
      expect(parseJiraTimestamp(input)).toBeNull();
    },
  );
});

describe('buildWindowJql', () => {
  const window = { from: '2026-08-27T00:00:00.000Z', to: '2026-11-25T00:00:00.000Z' };

  it('selects everything active in the window using time-zone-free bounds', () => {
    expect(buildWindowJql('10042', window)).toBe(
      'project = 10042 AND created <= 1795564800000 AND (updated >= 1787788800000 OR statusCategory != Done)',
    );
  });

  it.each(['ABC', '1 OR project = 2', '', '10042"'])('rejects the project ID %j', (id) => {
    expect(() => buildWindowJql(id, window)).toThrow('numeric');
  });

  it('rejects an empty or invalid window', () => {
    expect(() => buildWindowJql('1', { from: window.to, to: window.from })).toThrow('range');
    expect(() => buildWindowJql('1', { from: 'x', to: window.to })).toThrow('range');
  });
});

describe('Jira response schemas', () => {
  it('does not mistake Object.prototype.toString for a changelog value', () => {
    const parsed = changeItemSchema.parse({ field: 'assignee', fieldId: 'assignee', from: 'a' });
    expect(parsed.toLabel).toBeUndefined();
  });

  it('reads a real toString value', () => {
    expect(changeItemSchema.parse(JSON.parse('{"fieldId":"status","toString":"Done"}')).toLabel).toBe('Done');
  });

  it('drops free text and personal details from issues', () => {
    const parsed = jiraIssueSchema.parse({
      id: '1',
      key: 'A-1',
      fields: {
        created: 'x', updated: 'x', resolutiondate: null,
        summary: 'secret', description: 'secret',
        assignee: { accountId: 'abc', displayName: 'Real Name', emailAddress: 'real@example.invalid' },
      },
    });
    expect(JSON.stringify(parsed)).not.toMatch(/secret|Real Name|example\.invalid/);
  });
});
