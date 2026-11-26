import { router } from '@forge/bridge';

/** Opens the issue in Jira. Sample history's issues are invented, so their keys are plain text. */
export function IssueKey({ caseKey, sample }: { caseKey: string; sample?: boolean }) {
  if (sample) return <span>{caseKey}</span>;
  return (
    <button type="button" className="link-button" onClick={() => void router.open(`/browse/${caseKey}`)}>
      {caseKey}
    </button>
  );
}
