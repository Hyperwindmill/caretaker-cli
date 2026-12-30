import { useEffect, useRef, useState } from 'react';
import type { CaretakerConfig, AgentConfig, ProjectConfig, ProjectInspect } from 'caretaker-types';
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

// UX copy only — authoritative validation is host-side (lib/project_slug.ts).
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const ABSOLUTE_PATH_RE = /^(\/|[A-Za-z]:[\\/])/;
const PROJECT_FILE = '.caretaker/project.json';

interface ProjectsTabSettingsProps {
  config: CaretakerConfig;
  agents: AgentConfig[];
  postMessage: (msg: ViewToHost) => void;
}

export function ProjectsTabSettings({ config, agents, postMessage }: ProjectsTabSettingsProps) {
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
    setSyncProjectFile(false);
    resetFileState();
    setErrorMsg(null);
  };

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
          setImportNotice(`Imported from ${PROJECT_FILE} — review before saving.`);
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
    setImportNotice(`Reimported from ${PROJECT_FILE} — save to apply.`);
  };

  const validateAndSave = async () => {
    const trimmedName = name.trim();
    const trimmedDesc = description.trim();
    const trimmedDir = workingDir.trim();

    if (!trimmedName) {
      setErrorMsg('Project Name is required.');
      return;
    }
    const trimmedRepoUrl = repositoryUrl.trim();
    const repoUrlError = validateRepositoryUrl(trimmedRepoUrl);
    if (repoUrlError) {
      setErrorMsg(repoUrlError);
      return;
    }
    if (!trimmedDir && !trimmedRepoUrl) {
      setErrorMsg('Local Working Directory Path is required (or set a Repository URL to use a managed clone).');
      return;
    }
    if (!agentId) {
      setErrorMsg('An Agent must be assigned.');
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
        setErrorMsg('Project id must be 1-39 chars of a-z, 0-9 and hyphens (start/end alphanumeric) and unique.');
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
        if (!res.ok) failure = ((await res.json().catch(() => ({}))) as { error?: string }).error || `HTTP ${res.status}`;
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
        setErrorMsg(`Project saved, but writing ${PROJECT_FILE} failed: ${failure}`);
        return;
      }
    }

    setIsCreating(false);
    setEditingProject(null);
    resetFileState();
    setErrorMsg(null);
  };

  const deleteProject = async (id: string) => {
    if (!confirm('Are you sure you want to delete this project? All associated tasks will be permanently removed from disk.')) return;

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
        <h3>Registered Projects</h3>
        {!showForm && (
          <button className="btn btn--primary btn--xs" onClick={startCreate}>
            + Register Project
          </button>
        )}
      </div>

      {errorMsg && <div className="validation-error"><WarningIcon size={14} /> {errorMsg}</div>}

      {showForm ? (
        <div className="glass-form">
          <h4>{isCreating ? 'Register New Project' : `Edit Project: ${editingProject?.name}`}</h4>

          <div className="glass-form__body">
          <div className="form-group">
            <label htmlFor="project-id">Project ID {isCreating && <span style={{ opacity: 0.6 }}>(slug: a-z, 0-9, hyphens)</span>}</label>
            {isCreating ? (
              <input
                id="project-id"
                type="text"
                placeholder="e.g. backend-service"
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
            <label htmlFor="project-name">Project Name</label>
            <input
              id="project-name"
              type="text"
              placeholder="e.g. My Caretaker Agent Repo"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="form-group">
            <label htmlFor="project-description">Description</label>
            <textarea
              id="project-description"
              placeholder="What tasks will this agent perform on this repository?"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              style={{ minHeight: '60px', resize: 'vertical' }}
            />
          </div>

          <div className="form-group">
            <label htmlFor="project-dir">Local Directory Path (Absolute)</label>
            <FolderPicker
              id="project-dir"
              placeholder="e.g. /home/user/workspace/caretaker-cli"
              value={workingDir}
              onChange={setWorkingDir}
            />
            {importNotice && (
              <p style={{ fontSize: 'var(--text-sm)', opacity: 0.8, margin: '6px 0 0 0' }}>{importNotice}</p>
            )}
            {!importNotice && inspect?.projectFileError && (
              <p style={{ fontSize: 'var(--text-sm)', opacity: 0.8, margin: '6px 0 0 0' }}>
                <WarningIcon size={12} /> {PROJECT_FILE} not imported: {inspect.projectFileError}
              </p>
            )}
            {!importNotice && editingProject && inspect?.differs && (
              <p style={{ fontSize: 'var(--text-sm)', opacity: 0.8, margin: '6px 0 0 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span>{PROJECT_FILE} in the repo differs from this project.</span>
                <button type="button" className="btn btn--secondary btn--xs" onClick={reimport}>
                  Reimport
                </button>
              </p>
            )}
          </div>

          <div className="form-group">
            <label htmlFor="project-repo-url">Repository URL (optional)</label>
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
                title={inspect?.remote ? `Use ${inspect.remote}` : 'No git remote "origin" found in the directory above'}
                onClick={() => inspect?.remote && setRepositoryUrl(inspect.remote)}
              >
                Import
              </button>
            </div>
            <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0', lineHeight: 1.5 }}>
              Remote-backed project: caretaker clones this HTTPS repository itself (into the
              directory above, or a managed folder under <code>~/.caretaker/repos/</code> when the
              directory is left empty), pulls right before each task starts, and pushes task
              branches back to the remote. SSH URLs are not supported. When the directory is already
              a clone, caretaker points its <code>origin</code> at this URL (an SSH origin becomes HTTPS).
            </p>
          </div>

          {repositoryUrl.trim() && (
            <div className="form-group">
              <label htmlFor="project-repo-token">Repository access token (optional)</label>
              <SecretInput
                id="project-repo-token"
                value={repositoryToken}
                onChange={setRepositoryToken}
                hasSaved={!!editingProject?.repositoryToken}
                remove={removeRepoToken}
                onRemoveChange={setRemoveRepoToken}
                placeholder="e.g. a GitHub/GitLab PAT"
              />
              <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0' }}>
                Stored encrypted. Sent as the <code>x-access-token</code> password over HTTPS only —
                never embedded in the URL. Leave empty for public repositories.
              </p>
            </div>
          )}

          <div className="form-group">
            <label htmlFor="project-agent">Assigned Agent</label>
            <select
              id="project-agent"
              value={agentId}
              onChange={(e) => setAgentId(e.target.value)}
            >
              <option value="" disabled>-- Select Agent --</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="project-planner">Planner Agent Override (optional)</label>
            <select
              id="project-planner"
              value={plannerAgentId}
              onChange={(e) => setPlannerAgentId(e.target.value)}
            >
              <option value="">Same as assigned agent</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="project-reviewer">Reviewer Agent Override (optional)</label>
            <select
              id="project-reviewer"
              value={reviewerAgentId}
              onChange={(e) => setReviewerAgentId(e.target.value)}
            >
              <option value="">Same as assigned agent</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group" style={{ display: 'flex', gap: '16px' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <label htmlFor="project-planning-enabled">Planning Phase</label>
              <select
                id="project-planning-enabled"
                value={planningEnabled === true ? 'on' : planningEnabled === false ? 'off' : 'default'}
                onChange={(e) => setPlanningEnabled(e.target.value === 'default' ? null : e.target.value === 'on')}
              >
                <option value="default">Default (On)</option>
                <option value="on">On</option>
                <option value="off">Off</option>
              </select>
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <label htmlFor="project-review-enabled">Review at DONE</label>
              <select
                id="project-review-enabled"
                value={reviewEnabled === true ? 'on' : reviewEnabled === false ? 'off' : 'default'}
                onChange={(e) => setReviewEnabled(e.target.value === 'default' ? null : e.target.value === 'on')}
              >
                <option value="default">Default (On)</option>
                <option value="on">On</option>
                <option value="off">Off</option>
              </select>
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <label htmlFor="project-sdd-enabled">SDD Mode</label>
              <select
                id="project-sdd-enabled"
                value={sddEnabled === true ? 'on' : sddEnabled === false ? 'off' : 'default'}
                onChange={(e) => setSddEnabled(e.target.value === 'default' ? null : e.target.value === 'on')}
              >
                <option value="default">Default (Off)</option>
                <option value="on">On</option>
                <option value="off">Off</option>
              </select>
            </div>
          </div>
          <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0' }}>
            SDD mode lets the planner write markdown documents (specs, plans) during the planning
            phase. How and where they are written is up to this project's own conventions
            (AGENTS.md, agent prompt — e.g. superpowers specs). Everything else stays read-only.
          </p>

          <div className="form-group">
            <label htmlFor="project-bootstrap">Bootstrap Commands (one per line)</label>
            <textarea
              id="project-bootstrap"
              value={bootstrapText}
              onChange={(e) => setBootstrapText(e.target.value)}
              placeholder={'pnpm install\npnpm build'}
              rows={3}
              style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)' }}
            />
            <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0', lineHeight: 1.5 }}>
              Run once, in order, right after a task worktree is created (git projects only) — before
              the agent's first cycle, so it doesn't spend tokens on setup like <code>pnpm install</code>.
              The run stops and the task is blocked if any command fails.
              <br />
              <strong>One line = one command.</strong> Each line is run as a <em>separate</em> shell at
              the worktree root — this is <em>not</em> a single script. Shell state does not carry over,
              so a <code>cd</code> on one line has <em>no effect</em> on the next. Chain dependent steps on
              one line with <code>&amp;&amp;</code> instead, e.g.{' '}
              <code>cd sub && composer install</code>.
              <br />
              <strong>Heads up on how tasks work:</strong> each task runs on its own git worktree/branch,
              and every cycle commits <em>all</em> changes in that tree. So anything your bootstrap or the
              agent writes to the workspace that isn't in <code>.gitignore</code> gets committed to the
              branch — e.g. a package manager that drops a local store or cache in the repo (pnpm's
              <code>.pnpm-store/</code> under a bind-mounted Docker worktree is a common one). Make sure
              build/dependency artifacts are gitignored so they don't bloat the task branch.
            </p>
          </div>

          <div className="form-group">
            <label htmlFor="project-teardown">Teardown Commands (one per line)</label>
            <textarea
              id="project-teardown"
              value={teardownText}
              onChange={(e) => setTeardownText(e.target.value)}
              placeholder={'sh dev/worktree-env.sh --drop'}
              rows={3}
              style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)' }}
            />
            <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0', lineHeight: 1.5 }}>
              Run once, in order, right before a task worktree is removed — task done, manual discard,
              task deletion — to release what bootstrap set up (databases, containers, ports). Same rules
              as bootstrap: one line = one separate shell in the same directory. Unlike bootstrap, a
              failing command never blocks: the other lines still run, the failure is noted on the task
              and the worktree is removed anyway. Each line has a 5-minute timeout. Make them safe to
              run twice.
            </p>
          </div>

          <div className="form-group">
            <label htmlFor="project-max-run">Max run seconds per cycle (optional)</label>
            <input
              id="project-max-run"
              type="number"
              min={1}
              value={maxRunSecondsText}
              onChange={(e) => setMaxRunSecondsText(e.target.value)}
              placeholder="Default: 120 (native) / 900 (claude-code)"
            />
            <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0' }}>
              Wall-clock budget for a single heartbeat cycle, enforced as an abort for every provider.
              Tasks inherit this and can override it. Leave empty for the default.
            </p>
          </div>

          <div className="form-group">
            <label htmlFor="project-docker-image">Docker image (optional)</label>
            <input
              id="project-docker-image"
              type="text"
              value={dockerImage}
              onChange={(e) => setDockerImage(e.target.value)}
              placeholder="e.g. node:22  or  ./Dockerfile"
            />
            <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0', lineHeight: 1.5 }}>
              Run this project's autonomous task agents (dev, planning &amp; review) inside this image. Empty = run on the host.
              <br />
              A value starting with <code>.</code>, <code>/</code> or <code>\</code> is treated as a path to a <strong>Dockerfile</strong> (built per-project); anything else is a pullable image ref (e.g. <code>node:22</code>).
              <br />
              The container runs as your user, so put the package manager <em>in the image</em> (e.g. <code>corepack enable pnpm</code>) — <code>npm i -g</code> fails as non-root. Docker must be installed on the scheduler host.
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
                  Keep {PROJECT_FILE} in sync
                </label>
              </div>
              <p style={{ fontSize: 'var(--text-sm)', opacity: 0.65, margin: '6px 0 0 0', lineHeight: 1.5 }}>
                On save, write this project's shared settings (bootstrap, teardown, Docker image, budget,
                planning/review/SDD) to <code>{PROJECT_FILE}</code> in the directory above, for your team to
                commit. Agents, paths and tokens are never written. Leave it off to keep your changes local.
              </p>
            </div>
          )}
          </div>

          <div className="form-actions">
            <button className="btn btn--secondary" onClick={cancelForm}>
              Cancel
            </button>
            <button className="btn btn--primary" onClick={validateAndSave}>
              Save
            </button>
          </div>
        </div>
      ) : (
        <div className="settings-list">
          {projects.length === 0 ? (
            <p className="empty-message">No projects registered in settings. Add one to start organizing your autonomous tasks.</p>
          ) : (
            projects.map((proj) => {
              const assignedAgent = agents.find((a) => a.id === proj.agentId)?.name || 'Unknown Agent';
              return (
                <div key={proj.id} className="settings-card">
                  <div className="settings-card__body">
                    <div className="settings-card__title" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><FolderIcon size={14} /> {proj.name}</div>
                    {proj.description && <div className="settings-card__subtitle" style={{ fontSize: 'var(--text-sm)', opacity: 0.8, marginBottom: '4px' }}>{proj.description}</div>}
                    <div className="settings-card__subtitle" style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-xs)' }}>{proj.workingDir}</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '6px' }}>
                      <div className="settings-card__badge">Agent: {assignedAgent}</div>
                      {proj.dockerImage && <div className="settings-card__badge">Docker: {proj.dockerImage}</div>}
                    </div>
                    {proj.repositoryUrl && <ProjectRepoSync projectId={proj.id} />}
                  </div>
                  <div className="settings-card__actions">
                    <button
                      className="icon-btn"
                      onClick={() => startEdit(proj)}
                      title="Edit project"
                      aria-label="Edit project"
                    >
                      <EditIcon size={14} />
                    </button>
                    <button
                      className="icon-btn icon-btn--danger"
                      onClick={() => deleteProject(proj.id)}
                      title="Delete project"
                      aria-label="Delete project"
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
