import { AsyncSelect } from '@atlaskit/select';
import type { ProjectSummary } from '../../../../shared/schemas/api';
import { api } from '../services/api';
import { OptionLabel, wrapStyles } from './SelectOption';

const TYPE: Record<string, string> = {
  service_desk: 'Service project',
  software: 'Software project',
  business: 'Business project',
  product_discovery: 'Product Discovery project',
};

interface Option {
  label: string;
  value: string;
  name: string;
  detail: string;
}
const toOption = (project: ProjectSummary): Option => ({
  label: `${project.name} (${project.key})`,
  value: project.id,
  name: project.name,
  detail: `${project.key} · ${TYPE[project.typeKey] ?? 'Jira project'}`,
});

export function ProjectPicker({ project, onChange }: { project: ProjectSummary | null; onChange: (projectId: string) => void }) {
  return (
    <div className="scope-field scope-project">
      <label className="scope-label" htmlFor="project-picker">
        Project
      </label>
      <AsyncSelect<Option>
        inputId="project-picker"
        placeholder="Select a project"
        styles={wrapStyles<Option>()}
        defaultOptions
        value={project ? toOption(project) : null}
        loadOptions={async (query: string) => (await api.projects(query)).map(toOption)}
        formatOptionLabel={(option, { context }) => (context === 'menu' ? <OptionLabel name={option.name} detail={option.detail} /> : option.label)}
        onChange={(option) => option && onChange(option.value)}
      />
    </div>
  );
}
