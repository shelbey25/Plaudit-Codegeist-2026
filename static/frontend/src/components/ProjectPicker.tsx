import { useEffect, useState } from 'react';
import type { ProjectSummary } from '../../../../shared/schemas/api';
import { api, type ApiRequestError } from '../services/api';
import { LoadingRegion, SkeletonLine, useDelayed } from './Loading';
import { PickerList, PickerOption, PickerPage, PickerSearch } from './Picker';

const TYPE: Record<string, string> = {
  service_desk: 'Service project',
  software: 'Software project',
  business: 'Business project',
  product_discovery: 'Product Discovery project',
};

export const projectLabel = (project: ProjectSummary): string => `${project.name} (${project.key})`;

/** Projects the person can browse, searched as they type. */
export function ProjectPage({ current, onChoose, onBack }: { current: ProjectSummary | null; onChoose: (projectId: string) => void; onBack: () => void }) {
  const [query, setQuery] = useState('');
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loading = useDelayed(projects === null && error === null, 150);

  useEffect(() => {
    let stopped = false;
    // The first list comes at once; later ones wait for a pause in typing. Earlier results stay until then.
    const timer = setTimeout(
      () =>
        api.projects(query.trim()).then(
          (next) => {
            if (stopped) return;
            setProjects(next);
            setError(null);
          },
          (cause: ApiRequestError) => !stopped && setError(cause.message),
        ),
      query ? 250 : 0,
    );
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <PickerPage title="Project" description="Plaudit keeps each project's history separately. Projects you can browse in Jira are listed." onBack={onBack}>
      <PickerSearch label="Find a project by name or key" value={query} onChange={setQuery} />
      {error && <p className="muted">{error}</p>}
      {loading && (
        <LoadingRegion label="Loading projects">
          <div className="picker-skeleton">
            {[60, 45, 70, 50].map((width) => (
              <SkeletonLine key={width} width={`${width}%`} />
            ))}
          </div>
        </LoadingRegion>
      )}
      {projects && projects.length > 0 && (
        <PickerList>
          {projects.map((project) => (
            <PickerOption
              key={project.id}
              name={project.name}
              detail={`${project.key} · ${TYPE[project.typeKey] ?? 'Jira project'}`}
              current={current?.id === project.id}
              onSelect={() => onChoose(project.id)}
            />
          ))}
        </PickerList>
      )}
      {projects?.length === 0 && <p className="muted">{query.trim() ? `No project you can browse matches "${query.trim()}".` : 'No projects you can browse were found.'}</p>}
    </PickerPage>
  );
}
