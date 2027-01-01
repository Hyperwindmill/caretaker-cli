import { errorOf } from './server_text.js';
import { useEffect, useRef, useState } from 'react';
import type { CaretakerConfig, AgentConfig, ForgeKind, ProjectConfig, ProjectInspect } from 'caretaker-types';
import type { ViewToHost } from './bridge.js';
import FolderPicker from './FolderPicker.js';
import { WarningIcon, FolderIcon, EditIcon, DeleteIcon } from './icons.js';
import {
  formToProjectFile,
  projectFileToForm,
  validateRepositoryUrl,
  type ProjectFileFormFields,
} from './project_form_utils.js';
import { ProjectRepoSync } from './ProjectRepoSync.js';
import { mergedSecret } from './secret_field.js';
import { SecretInput } from './SecretInput.js';
import { Trans, useTranslation } from 'react-i18next';
import { TAGS } from './i18n/tags.js';

// UX copy only — authoritative validation is host-side (lib/project_slug.ts).
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const ABSOLUTE_PATH_RE = /^(\/|[A-Za-z]:[\\/])/;
const PROJECT_FILE = '.caretaker/project.json';

interface ProjectsTabSettingsProps {
  config: CaretakerConfig;
  agents: AgentConfig[];
  postMessage: (msg: ViewToHost) => void;
  /** Start with the form of a new project in this directory. */
  newDir?: string;
}

export function ProjectsTabSettings({ newDir, config, agents, postMessage }: ProjectsTabSettingsProps) {
  const { t } = useTranslation();
  const [editingProject, setEditingProject] = useState<ProjectConfig | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  // Form states
  const [slugText, setSlugText] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [workingDir, setWorkingDir] = useState('');
  const [agentId, setAgentId] = useState('');
  const [plannerAgentId, setPlannerAgentId] = useState('');
  const [reviewerAgentId, setReviewerAgentId] = useState('');
  const [planningEnabled, setPlanningEnabled] = useState<boolean | null>(null);
  const [reviewEnabled, setReviewEnabled] = useState<boolean | null>(null);
  const [sddEnabled, setSddEnabled] = useState<boolean | null>(null);
  const [bootstrapText, setBootstrapText] = useState('');
  const [teardownText, setTeardownText] = useState('');
  const [maxRunSecondsText, setMaxRunSecondsText] = useState('');
  const [dockerImage, setDockerImage] = useState('');
  const [repositoryUrl, setRepositoryUrl] = useState('');
  const [repositoryToken, setRepositoryToken] = useState('');
  const [removeRepoToken, setRemoveRepoToken] = useState(false);
  const [forge, setForge] = useState<ForgeKind | ''>('');
  const [forgeUrl, setForgeUrl] = useState('');
  const [syncProjectFile, setSyncProjectFile] = useState(false);
  const [inspect, setInspect] = useState<ProjectInspect | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  // The directory whose project file was auto-imported on create, so a later
  // inspect of the same directory does not overwrite the user's edits.
  const importedDirRef = useRef<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const projects = config.projects || [];

  const applyFileFields = (f: ProjectFileFormFields) => {
    setBootstrapText(f.bootstrapText);
    setTeardownText(f.teardownText);
    setDockerImage(f.dockerImage);
    setMaxRunSecondsText(f.maxRunSecondsText);
    setPlanningEnabled(f.planningEnabled);
    setReviewEnabled(f.reviewEnabled);
    setSddEnabled(f.sddEnabled);
  };

  const resetFileState = () => {
    setInspect(null);
    setImportNotice(null);
    importedDirRef.current = null;
  };

  const startEdit = (proj: ProjectConfig) => {
    setEditingProject(proj);
    setIsCreating(false);
    setSlugText(proj.id);
    setName(proj.name);
    setDescription(proj.description || '');
    setWorkingDir(proj.workingDir);
    setAgentId(proj.agentId);
    setPlannerAgentId(proj.plannerAgentId || '');
    setReviewerAgentId(proj.reviewerAgentId || '');
    setPlanningEnabled(proj.planningEnabled !== undefined ? proj.planningEnabled : null);
    setReviewEnabled(proj.reviewEnabled !== undefined ? proj.reviewEnabled : null);
    setSddEnabled(proj.sddEnabled !== undefined ? proj.sddEnabled : null);
    setBootstrapText((proj.bootstrapCommands || []).join('\n'));
    setTeardownText((proj.teardownCommands || []).join('\n'));
    setMaxRunSecondsText(proj.maxRunSeconds ? String(proj.maxRunSeconds) : '');
    setDockerImage(proj.dockerImage || '');
    setRepositoryUrl(proj.repositoryUrl || '');
    setRepositoryToken('');
    setRemoveRepoToken(false);
    setForge(proj.forge || '');
    setForgeUrl(proj.forgeUrl || '');
    setSyncProjectFile(proj.syncProjectFile === true);
    resetFileState();
    setErrorMsg(null);
  };

  const startCreate = () => {
    setIsCreating(true);
    setEditingProject(null);
    setSlugText('');
    setName('');
    setDescription('');
    setWorkingDir('');
    setAgentId(agents[0]?.id || '');
    setPlannerAgentId('');
    setReviewerAgentId('');
    setPlanningEnabled(null);
    setReviewEnabled(null);
    setSddEnabled(null);
    setBootstrapText('');
    setTeardownText('');
    setMaxRunSecondsText('');
    setDockerImage('');
    setRepositoryUrl('');
    setRepositoryToken('');
    setRemoveRepoToken(false);
    setForge('');
    setForgeUrl('');
    setSyncProjectFile(false);
    resetFileState();
    setErrorMsg(null);
  };

  useEffect(() => {
    if (!newDir) return;
    const base = newDir.split(/[/\\]/).pop() || '';
    startCreate();
    setWorkingDir(newDir);
    setName(base);
    setSlugText(base.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 39).replace(/^-+|-+$/g, ''));
  }, [newDir]);

  const cancelForm = () => {
    setIsCreating(false);
    setEditingProject(null);
    resetFileState();
    setErrorMsg(null);
  };

  const showForm = isCreating || editingProject !== null;
  const editingId = editingProject?.id;

  // Inspect the directory once the field settles: its `origin` feeds the
  // Import button, its project file is imported on create and compared on edit.
  useEffect(() => {
    const dir = workingDir.trim();
    // Drop the previous directory's result at once: Import or Reimport must
    // never act on a directory the field no longer names.
    setInspect(null);
    if (!showForm || !ABSOLUTE_PATH_RE.test(dir)) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const query = `dir=${encodeURIComponent(dir)}${editingId ? `&projectId=${encodeURIComponent(editingId)}` : ''}`;
        const res = await fetch(`/api/projects/inspect?${query}`);
        if (!res.ok || cancelled) return;
        const result = (await res.json()) as ProjectInspect;
        if (cancelled) return;
        setInspect(result);
        if (!editingId && result.projectFile && importedDirRef.current !== dir) {
          importedDirRef.current = dir;
          applyFileFields(projectFileToForm(result.projectFile));
          setImportNotice(t('projects.imported', { file: PROJECT_FILE }));
        }
      } catch {
        // Inspect is a convenience: without it the form works as before.
      }
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [workingDir, showForm, editingId]);

  const reimport = () => {
    if (!inspect?.projectFile) return;
    applyFileFields(projectFileToForm(inspect.projectFile));
    setImportNotice(t('projects.reimported', { file: PROJECT_FILE }));
  };

  const validateAndSave = async () => {
    const trimmedName = name.trim();
    const trimmedDesc = description.trim();
    const trimmedDir = workingDir.trim();

    if (!trimmedName) {
      setErrorMsg(t('projects.nameRequired'));
      return;
    }
    const trimmedRepoUrl = repositoryUrl.trim();
    const webUrl = forge ? forgeUrl.trim() : '';
    const repoUrlError = validateRepositoryUrl(trimmedRepoUrl) || validateRepositoryUrl(webUrl);
    if (repoUrlError) {
      setErrorMsg(repoUrlError);
      return;
    }
    if (!trimmedDir && !trimmedRepoUrl) {
      setErrorMsg(t('projects.dirRequired'));
      return;
    }
    if (!agentId) {
      setErrorMsg(t('projects.agentRequired'));
      return;
    }

    const bootstrapCommands = bootstrapText
      .split('\n')
      .map((c) => c.trim())
      .filter(Boolean);

    const teardownCommands = teardownText
      .split('\n')
      .map((c) => c.trim())
      .filter(Boolean);

    const parsedMaxRun = parseInt(maxRunSecondsText.trim(), 10);
    const maxRunSeconds = Number.isFinite(parsedMaxRun) && parsedMaxRun > 0 ? parsedMaxRun : null;

    const trimmedDocker = dockerImage.trim();

    const updatedProjects = [...projects];
    let createdProject: ProjectConfig | null = null;

    if (isCreating) {
      const slug = slugText.trim();
      if (!SLUG_RE.test(slug) || projects.some((p) => p.id === slug)) {
        setErrorMsg(t('projects.idInvalid'));
        return;
      }
      const newProj: ProjectConfig = {
        id: slug,
        name: trimmedName,
        description: trimmedDesc,
        workingDir: trimmedDir,
        agentId,
        active: true,
        plannerAgentId: plannerAgentId || null,
        reviewerAgentId: reviewerAgentId || null,
        planningEnabled,
        reviewEnabled,
        sddEnabled,
        bootstrapCommands,
        teardownCommands,
        maxRunSeconds,
        dockerImage: trimmedDocker || null,
        repositoryUrl: trimmedRepoUrl || null,
        repositoryToken: trimmedRepoUrl && repositoryToken.trim() ? repositoryToken.trim() : null,
        forge: forge || null,
        forgeUrl: webUrl || null,
        syncProjectFile: !!trimmedDir && syncProjectFile,
      };
      updatedProjects.push(newProj);
      createdProject = newProj;
    } else if (editingProject) {
      const idx = updatedProjects.findIndex((p) => p.id === editingProject.id);
      if (idx !== -1) {
        updatedProjects[idx] = {
          ...editingProject,
          name: trimmedName,
          description: trimmedDesc,
          workingDir: trimmedDir,
          agentId,
          plannerAgentId: plannerAgentId || null,
          reviewerAgentId: reviewerAgentId || null,
          planningEnabled,
          reviewEnabled,
          sddEnabled,
          bootstrapCommands,
          teardownCommands,
          maxRunSeconds,
          dockerImage: trimmedDocker || null,
          repositoryUrl: trimmedRepoUrl || null,
          repositoryToken: trimmedRepoUrl
            ? (mergedSecret(editingProject.repositoryToken, repositoryToken, removeRepoToken) ?? null)
            : null,
          forge: forge || null,
          forgeUrl: webUrl || null,
          syncProjectFile: !!trimmedDir && syncProjectFile,
        };
      }
    }

    postMessage({
      type: 'saveConfig',
      config: {
        ...config,
        projects: updatedProjects,
      },
    });

    if (trimmedDir && syncProjectFile && inspect?.isRepo) {
      const settings = formToProjectFile({
        bootstrapText,
        teardownText,
        dockerImage,
        maxRunSecondsText,
        planningEnabled,
        reviewEnabled,
        sddEnabled,
      });
      let failure: string | null = null;
      try {
        const res = await fetch('/api/projects/project-file', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dir: trimmedDir, settings }),
        });
        if (!res.ok) failure = errorOf(await res.json().catch(() => null)) || `HTTP ${res.status}`;
      } catch (err) {
        failure = String(err);
      }
      if (failure) {
        // The config is already saved; keep the form open so a retry is one
        // click — as an edit, since the project now exists and a second
        // create would fail the slug uniqueness check.
        if (createdProject) {
          setIsCreating(false);
          setEditingProject(createdProject);
        }
        setErrorMsg(t('projects.writeFailed', { file: PROJECT_FILE, error: failure }));
        return;
      }
    }

    setIsCreating(false);
    setEditingProject(null);
    resetFileState();
    setErrorMsg(null);
  };

  const deleteProject = async (id: string) => {
    if (!confirm(t('projects.deleteConfirm'))) return;

    // The DELETE route is the whole delete: it removes the project from the
    // config, its tasks/messages from the store, and the managed clone. A
    // config save cannot delete a project.
    try {
      await fetch(`/api/projects/${id}`, { method: 'DELETE' });
    } catch (err) {
      console.error('Failed to delete project:', err);
    }
    postMessage({ type: 'getSettingsData' });
  };

  return (
    <div className="tab-pane projects-tab-settings">
      <div className="tab-pane__header">
        <h3>{t('projects.title')}</h3>
        {!showForm && (
          <button className="btn btn--primary btn--xs" onClick={startCreate}>
            {t('projects.register')}
          </button>
        )}
      </div>

      {errorMsg && <div className="validation-error"><WarningIcon size={14} /> {errorMsg}</div>}

      {showForm ? (
        <div className="glass-form">
          <h4>{isCreating ? t('projects.newTitle') : t('projects.editTitle', { name: editingProject?.name })}</h4>

          <div className="glass-form__body">
          <div className="form-group">
            <label htmlFor="project-id">{t('projects.id')} {isCreating && <span style={{ opacity: 0.6 }}>{t('projects.idHint')}</span>}</label>
            {isCreating ? (
              <input
                id="project-id"
                type="text"
                placeholder={t('projects.idPlaceholder')}
                value={slugText}
                onChange={(e) => setSlugText(e.target.value.toLowerCase())}
              />
            ) : (
              <input
                id="project-id"
                type="text"
                value={editingProject?.id || ''}
                disabled
                style={{ opacity: 0.7, cursor: 'not-allowed' }}
              />
            )}
          </div>

          <div className="form-group">
            <label htmlFor="project-name">{t('projects.name')}</label>
            <input
              id="project-name"
              type="text"
              placeholder={t('projects.namePlaceholder')}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label htmlFor="project-description">{t('projects.description')}</label>
            <textarea
              id="project-description"
              placeholder={t('projects.descriptionPlaceholder')}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              style={{ minHeight: '60px', resize: 'vertical' }}
            />
          </div>

          <div className="form-group">
            <label htmlFor="project-dir">{t('projects.dir')}</label>
            <FolderPicker
              id="project-dir"
              placeholder={t('projects.dirPlaceholder')}
              value={workingDir}
              onChange={setWorkingDir}
            />
            {importNotice && (
              <p style={{ fontSize: 'var(--text-sm)', opacity: 0.8, margin: '6px 0 0 0' }}>{importNotice}</p>
            )}
            {!importNotice && inspect?.projectFileError && (
              <p style={{ fontSize: 'var(--text-sm)', opacity: 0.8, margin: '6px 0 0 0' }}>
                <WarningIcon size={12} /> <Trans t={t} i18nKey="projects.fileNotImported" values={{ file: PROJECT_FILE, error: inspect.projectFileError }} />
              </p>
            )}
            {!importNotice && editingProject && inspect?.differs && (
              <p style={{ fontSize: 'var(--text-sm)', opacity: 0.8, margin: '6px 0 0 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span><Trans t={t} i18nKey="projects.fileDiffers" values={{ file: PROJECT_FILE }} /></span>
                <button type="button" className="btn btn--secondary btn--xs" onClick={reimport}>
                  {t('projects.reimport')}
                </button>
              </p>
            )}
          </div>

          <div className="form-group">
            <label htmlFor="project-repo-url">{t('projects.repoUrl')}</label>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                id="project-repo-url"
                type="text"
                placeholder="https://github.com/org/repo.git"
                value={repositoryUrl}
                onChange={(e) => setRepositoryUrl(e.target.value)}
                style={{ flex: 1 }}
              />
              <button
                type="button"
                className="btn btn--secondary btn--xs"
                disabled={!inspect?.remote}
                title={inspect?.remote ? t('projects.useRemote', { url: inspect.remote }) : t('projects.noRemote')}
                onClick={() => inspect?.remote && setRepositoryUrl(inspect.remote)}
              >
                {t('projects.import')}
              </button>
            </div>
            <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0', lineHeight: 1.5 }}>
              <Trans t={t} i18nKey="projects.repoUrlHint" components={TAGS} />
            </p>
          </div>

          {repositoryUrl.trim() && (
            <div className="form-group">
              <label htmlFor="project-repo-token">{t('projects.token')}</label>
              <SecretInput
                id="project-repo-token"
                value={repositoryToken}
                onChange={setRepositoryToken}
                hasSaved={!!editingProject?.repositoryToken}
                remove={removeRepoToken}
                onRemoveChange={setRemoveRepoToken}
                placeholder={t('projects.tokenPlaceholder')}
              />
              <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0' }}>
                <Trans t={t} i18nKey="projects.tokenHint" components={TAGS} />
              </p>
            </div>
          )}

          <div className="form-group">
            <label htmlFor="project-forge">{t('projects.forge')}</label>
            <select id="project-forge" value={forge} onChange={(e) => setForge(e.target.value as ForgeKind | '')}>
              <option value="">{t('projects.forgeAuto')}</option>
              <option value="github">GitHub</option>
              <option value="gitlab">GitLab</option>
            </select>
            {forge && (
              <input
                type="text"
                aria-label={t('projects.forgeUrl')}
                placeholder={t('projects.forgeUrl')}
                value={forgeUrl}
                onChange={(e) => setForgeUrl(e.target.value)}
                style={{ marginTop: '8px' }}
              />
            )}
            <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0', lineHeight: 1.5 }}>
              <Trans t={t} i18nKey="projects.forgeHint" components={TAGS} />
            </p>
          </div>

          <div className="form-group">
            <label htmlFor="project-agent">{t('projects.assignedAgent')}</label>
            <select
              id="project-agent"
              value={agentId}
              onChange={(e) => setAgentId(e.target.value)}
            >
              <option value="" disabled>{t('chat.selectAgentOption')}</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="project-planner">{t('projects.planner')}</label>
            <select
              id="project-planner"
              value={plannerAgentId}
              onChange={(e) => setPlannerAgentId(e.target.value)}
            >
              <option value="">{t('projects.sameAgent')}</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="project-reviewer">{t('projects.reviewer')}</label>
            <select
              id="project-reviewer"
              value={reviewerAgentId}
              onChange={(e) => setReviewerAgentId(e.target.value)}
            >
              <option value="">{t('projects.sameAgent')}</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group" style={{ display: 'flex', gap: '16px' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <label htmlFor="project-planning-enabled">{t('projects.planning')}</label>
              <select
                id="project-planning-enabled"
                value={planningEnabled === true ? 'on' : planningEnabled === false ? 'off' : 'default'}
                onChange={(e) => setPlanningEnabled(e.target.value === 'default' ? null : e.target.value === 'on')}
              >
                <option value="default">{t('projects.defaultOn')}</option>
                <option value="on">{t('common.on')}</option>
                <option value="off">{t('common.off')}</option>
              </select>
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <label htmlFor="project-review-enabled">{t('projects.review')}</label>
              <select
                id="project-review-enabled"
                value={reviewEnabled === true ? 'on' : reviewEnabled === false ? 'off' : 'default'}
                onChange={(e) => setReviewEnabled(e.target.value === 'default' ? null : e.target.value === 'on')}
              >
                <option value="default">{t('projects.defaultOn')}</option>
                <option value="on">{t('common.on')}</option>
                <option value="off">{t('common.off')}</option>
              </select>
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <label htmlFor="project-sdd-enabled">{t('projects.sdd')}</label>
              <select
                id="project-sdd-enabled"
                value={sddEnabled === true ? 'on' : sddEnabled === false ? 'off' : 'default'}
                onChange={(e) => setSddEnabled(e.target.value === 'default' ? null : e.target.value === 'on')}
              >
                <option value="default">{t('projects.defaultOff')}</option>
                <option value="on">{t('common.on')}</option>
                <option value="off">{t('common.off')}</option>
              </select>
            </div>
          </div>
          <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0' }}>
            {t('projects.sddHint')}
          </p>

          <div className="form-group">
            <label htmlFor="project-bootstrap">{t('projects.bootstrap')}</label>
            <textarea
              id="project-bootstrap"
              value={bootstrapText}
              onChange={(e) => setBootstrapText(e.target.value)}
              placeholder={'pnpm install\npnpm build'}
              rows={3}
              style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)' }}
            />
            <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0', lineHeight: 1.5 }}>
              <Trans t={t} i18nKey="projects.bootstrapHint" components={TAGS} />
            </p>
          </div>

          <div className="form-group">
            <label htmlFor="project-teardown">{t('projects.teardown')}</label>
            <textarea
              id="project-teardown"
              value={teardownText}
              onChange={(e) => setTeardownText(e.target.value)}
              placeholder={'sh dev/worktree-env.sh --drop'}
              rows={3}
              style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)' }}
            />
            <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0', lineHeight: 1.5 }}>
              {t('projects.teardownHint')}
            </p>
          </div>

          <div className="form-group">
            <label htmlFor="project-max-run">{t('projects.maxRun')}</label>
            <input
              id="project-max-run"
              type="number"
              min={1}
              value={maxRunSecondsText}
              onChange={(e) => setMaxRunSecondsText(e.target.value)}
              placeholder={t('projects.maxRunPlaceholder')}
            />
            <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0' }}>
              {t('projects.maxRunHint')}
            </p>
          </div>

          <div className="form-group">
            <label htmlFor="project-docker-image">{t('projects.dockerImage')}</label>
            <input
              id="project-docker-image"
              type="text"
              value={dockerImage}
              onChange={(e) => setDockerImage(e.target.value)}
              placeholder={t('projects.dockerPlaceholder')}
            />
            <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0', lineHeight: 1.5 }}>
              <Trans t={t} i18nKey="projects.dockerHint" components={TAGS} />
            </p>
          </div>

          {workingDir.trim() && inspect?.isRepo && (
            <div className="form-group">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input
                  id="project-sync-file"
                  type="checkbox"
                  checked={syncProjectFile}
                  onChange={(e) => setSyncProjectFile(e.target.checked)}
                  style={{ width: 'auto', cursor: 'pointer' }}
                />
                <label htmlFor="project-sync-file" style={{ cursor: 'pointer', fontWeight: 600, fontSize: 'var(--text-md)' }}>
                  <Trans t={t} i18nKey="projects.syncFile" values={{ file: PROJECT_FILE }} />
                </label>
              </div>
              <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0', lineHeight: 1.5 }}>
                <Trans t={t} i18nKey="projects.syncFileHint" values={{ file: PROJECT_FILE }} components={TAGS} />
              </p>
            </div>
          )}
          </div>

          <div className="form-actions">
            <button className="btn btn--secondary" onClick={cancelForm}>
              {t('common.cancel')}
            </button>
            <button className="btn btn--primary" onClick={validateAndSave}>
              {t('common.save')}
            </button>
          </div>
        </div>
      ) : (
        <div className="settings-list">
          {projects.length === 0 ? (
            <p className="empty-message">{t('projects.empty')}</p>
          ) : (
            projects.map((proj) => {
              const assignedAgent = agents.find((a) => a.id === proj.agentId)?.name || t('projects.unknownAgent');
              return (
                <div key={proj.id} className="settings-card">
                  <div className="settings-card__body">
                    <div className="settings-card__title" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><FolderIcon size={14} /> {proj.name}</div>
                    {proj.description && <div className="settings-card__subtitle" style={{ fontSize: 'var(--text-sm)', opacity: 0.8, marginBottom: '4px' }}>{proj.description}</div>}
                    <div className="settings-card__subtitle" style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)' }}>{proj.workingDir}</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '6px' }}>
                      <div className="settings-card__badge">{t('projects.agent', { agent: assignedAgent })}</div>
                      {proj.dockerImage && <div className="settings-card__badge">{t('projects.docker', { image: proj.dockerImage })}</div>}
                    </div>
                    {proj.repositoryUrl && <ProjectRepoSync projectId={proj.id} />}
                  </div>
                  <div className="settings-card__actions">
                    <button
                      className="icon-btn"
                      onClick={() => startEdit(proj)}
                      title={t('projects.edit')}
                      aria-label={t('projects.edit')}
                    >
                      <EditIcon size={14} />
                    </button>
                    <button
                      className="icon-btn icon-btn--danger"
                      onClick={() => deleteProject(proj.id)}
                      title={t('projects.delete')}
                      aria-label={t('projects.delete')}
                    >
                      <DeleteIcon size={14} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
