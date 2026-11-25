import { AsyncSelect } from '@atlaskit/select';
import type { ProjectSummary } from '../../../../shared/schemas/api';
import { api } from '../services/api';

interface Option {
  label: string;
  value: string;
}
const toOption = (project: ProjectSummary): Option => ({ label: `${project.name} (${project.key})`, value: project.id });

export function ProjectPicker({ project, onChange }: { project: ProjectSummary | null; onChange: (projectId: string) => void }) {
  return (
    <div className="project-picker">
      <AsyncSelect<Option>
        inputId="project-picker"
        aria-label="Jira project"
        placeholder="Select a project"
        styles={{
          // Long names wrap instead of ending in an ellipsis.
          singleValue: (base) => ({ ...base, whiteSpace: 'normal', overflow: 'visible', textOverflow: 'clip', overflowWrap: 'anywhere' }),
          option: (base) => ({ ...base, whiteSpace: 'normal', overflowWrap: 'anywhere' }),
        }}
        defaultOptions
        value={project ? toOption(project) : null}
        loadOptions={async (query: string) => (await api.projects(query)).map(toOption)}
        onChange={(option) => option && onChange(option.value)}
      />
    </div>
  );
}
