import { Fragment, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { ReportFrame } from '@/components/ReportFrame';
import {
  createMenuItem,
  deleteMenuItem,
  fetchMenuAdmin,
  labelFor,
  menuBranchAnswers,
  menuItemAnswers,
  menuItemsUnder,
  placeMenuItem,
  setMenuItemVisibility,
  updateMenuItem,
  type MenuAdmin,
  type MenuAdminEntry,
} from '@/lib/menu';
import type { ApiError } from '@/lib/api';
import { useMay } from '@/lib/rights';
import { IconChevron, IconSearch } from '@/components/icons';

function IconGrip({ className }: { readonly className?: string }): React.JSX.Element {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="3" r="1.5" />
      <circle cx="11" cy="3" r="1.5" />
      <circle cx="5" cy="8" r="1.5" />
      <circle cx="11" cy="8" r="1.5" />
      <circle cx="5" cy="13" r="1.5" />
      <circle cx="11" cy="13" r="1.5" />
    </svg>
  );
}

interface DragTargetInfo {
  readonly id: string;
  readonly position: 'before' | 'after' | 'inside';
}

/**
 * Editing the navigation menu.
 *
 * Allows administrators to show, hide, reorder (via intuitive drag-and-drop or arrows),
 * regroup, and extend the navigation menu seamlessly.
 */
export function MenuAdministrationPage(): React.JSX.Element {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const may = useMay('platform:menu');
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());

  // Drag-and-drop state
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragTarget, setDragTarget] = useState<DragTargetInfo | null>(null);

  const query = useQuery<MenuAdmin, ApiError>({
    queryKey: ['admin-menu'],
    queryFn: fetchMenuAdmin,
  });

  const refresh = async (): Promise<void> => {
    setError(null);
    await queryClient.invalidateQueries({ queryKey: ['admin-menu'] });
    await queryClient.invalidateQueries({ queryKey: ['menu'] });
  };

  const mutation = useMutation<void, ApiError, () => Promise<void>>({
    mutationFn: (action) => action(),
    onSuccess: refresh,
    onError: (failure) => setError(failure.detail || failure.code),
  });

  const run = (action: () => Promise<void>): void => {
    setError(null);
    mutation.mutate(action);
  };

  const toggleCollapse = (id: string): void => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleDropOnItem = (
    targetEntry: MenuAdminEntry,
    targetParentId: string | null,
  ): void => {
    setDraggedId(null);
    setDragTarget(null);

    if (!draggedId || !dragTarget || draggedId === targetEntry.id) return;

    const inside = dragTarget.position === 'inside';
    const parentId = inside ? targetEntry.id : targetParentId;
    const siblings = inside
      ? targetEntry.children
      : menuItemsUnder(query.data?.items ?? [], targetParentId);
    const others = siblings.filter((entry) => entry.id !== draggedId);
    const beside = others.findIndex((entry) => entry.id === targetEntry.id);
    const at = inside
      ? others.length
      : dragTarget.position === 'before'
        ? beside
        : beside + 1;

    run(() => placeMenuItem(draggedId, parentId, siblings, at));
  };

  const controls = may('create') ? (
    <AddEntryForm
      busy={mutation.isPending}
      onCreate={(code, label, route) =>
        run(async () => {
          await createMenuItem({
            code,
            label,
            module: 'accounting',
            route: route || null,
          });
        })
      }
    />
  ) : null;

  return (
    <ReportFrame
      title={t('nav.menuAdministration')}
      controls={controls}
      query={query}
      firmWide
    >
      {(data) => (
        <div className="space-y-4">
          {error && (
            <div className="page-notice no-print">
              <p role="alert" className="alert-error">
                {error}
              </p>
            </div>
          )}

          {/* User Guide & Search Bar */}
          <div className="flex flex-col gap-3 rounded-xl border border-line bg-surface-2/60 p-3 sm:flex-row sm:items-center sm:justify-between">
            {may('edit') && (
              <div className="hidden items-center gap-2 text-xs text-ink-muted sm:flex">
                <span className="flex size-6 items-center justify-center rounded-md bg-accent/15 text-accent font-bold">
                  ⠿
                </span>
                <span>{t('menuAdmin.dragHint')}</span>
              </div>
            )}

            <div className="relative min-w-56">
              <IconSearch className="pointer-events-none absolute start-2.5 top-2.5 size-3.5 text-ink-muted" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('menuAdmin.search')}
                aria-label={t('menuAdmin.search')}
                className="field-input-sm ps-8 w-full"
              />
            </div>
          </div>

          {/*
            Columns give way as the screen narrows: the permission first, then the
            route, which moves under the entry's name. On a phone the grip goes too —
            a finger cannot drag a row — and the buttons move under the name, so the
            whole entry reads down one column instead of off the edge.
          */}
          <div className="table-wrap">
            <table className="table w-full">
              <thead className="bg-surface-3">
                <tr>
                  <th className="hidden w-10 px-2 py-2.5 text-center font-semibold text-xs text-ink-muted sm:table-cell">
                    #
                  </th>
                  <th className="px-3 py-2.5 text-start font-semibold text-xs text-ink">
                    {t('menuAdmin.entry')}
                  </th>
                  <th className="hidden px-3 py-2.5 text-start font-semibold text-xs text-ink md:table-cell">
                    {t('menuAdmin.route')}
                  </th>
                  <th className="hidden px-3 py-2.5 text-start font-semibold text-xs text-ink lg:table-cell">
                    {t('menuAdmin.permission')}
                  </th>
                  <th className="hidden px-3 py-2.5 text-end font-semibold text-xs text-ink sm:table-cell">
                    {t('menuAdmin.actions')}
                  </th>
                </tr>
              </thead>

              <tbody>
                {data.items.map((entry, index) => (
                  <EntryRows
                    key={entry.id}
                    entry={entry}
                    siblings={data.items}
                    index={index}
                    parentId={null}
                    depth={0}
                    busy={mutation.isPending}
                    search={search.trim().toLowerCase()}
                    collapsedIds={collapsedIds}
                    toggleCollapse={toggleCollapse}
                    draggedId={draggedId}
                    dragTarget={dragTarget}
                    setDraggedId={setDraggedId}
                    setDragTarget={setDragTarget}
                    onDropOnItem={handleDropOnItem}
                    run={run}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </ReportFrame>
  );
}

/**
 * One entry's row, and the rows of everything beneath it with drag-and-drop capabilities.
 */
function EntryRows({
  entry,
  siblings,
  index,
  parentId,
  depth,
  busy,
  search,
  collapsedIds,
  toggleCollapse,
  draggedId,
  dragTarget,
  setDraggedId,
  setDragTarget,
  onDropOnItem,
  run,
}: {
  readonly entry: MenuAdminEntry;
  readonly siblings: readonly MenuAdminEntry[];
  readonly index: number;
  readonly parentId: string | null;
  readonly depth: number;
  readonly busy: boolean;
  readonly search: string;
  readonly collapsedIds: ReadonlySet<string>;
  readonly toggleCollapse: (id: string) => void;
  readonly draggedId: string | null;
  readonly dragTarget: DragTargetInfo | null;
  readonly setDraggedId: (id: string | null) => void;
  readonly setDragTarget: (target: DragTargetInfo | null) => void;
  readonly onDropOnItem: (entry: MenuAdminEntry, parentId: string | null) => void;
  readonly run: (action: () => Promise<void>) => void;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const may = useMay('platform:menu');

  const name = labelFor(entry, i18n.language);
  const isHeading = entry.route === null;
  const hasChildren = entry.children.length > 0;
  // A search opens what it finds: a match inside a closed heading would show nothing.
  const isCollapsed = search === '' && collapsedIds.has(entry.id);
  const isDraggingThis = draggedId === entry.id;
  const isTargetOfDrop = dragTarget?.id === entry.id;

  if (search !== '' && !menuBranchAnswers(entry, search)) {
    return <Fragment />;
  }

  const moveTo = (at: number): void =>
    run(() => placeMenuItem(entry.id, parentId, siblings, at));

  const handleDragStart = (e: React.DragEvent): void => {
    e.dataTransfer.setData('text/plain', entry.id);
    e.dataTransfer.effectAllowed = 'move';
    setDraggedId(entry.id);
  };

  const handleDragOver = (e: React.DragEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';

    if (!draggedId || draggedId === entry.id) {
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const relY = (e.clientY - rect.top) / rect.height;

    let position: 'before' | 'after' | 'inside';
    if (isHeading) {
      if (relY < 0.25) position = 'before';
      else if (relY > 0.75) position = 'after';
      else position = 'inside';
    } else {
      position = relY < 0.5 ? 'before' : 'after';
    }

    if (!dragTarget || dragTarget.id !== entry.id || dragTarget.position !== position) {
      setDragTarget({ id: entry.id, position });
    }
  };

  const handleDragLeave = (e: React.DragEvent): void => {
    e.preventDefault();
    if (dragTarget?.id === entry.id) {
      setDragTarget(null);
    }
  };

  const handleDrop = (e: React.DragEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    onDropOnItem(entry, parentId);
  };

  // A path reads left to right whatever the language: in Arabic it came out as
  // "dashboard/".
  const destination = entry.route ? (
    <span
      dir="ltr"
      className="font-mono text-xs rounded bg-surface-2 px-1.5 py-0.5 text-ink [overflow-wrap:anywhere]"
    >
      {entry.route}
    </span>
  ) : (
    <span className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">
      {t('menuAdmin.heading')}
    </span>
  );

  const actions = (
    <div className="flex flex-wrap gap-1 sm:justify-end xl:flex-nowrap">
      {may('edit') && (
        <>
          <ActionButton
            label="↑"
            title={t('menuAdmin.moveUp')}
            disabled={busy || index === 0}
            onClick={() => moveTo(index - 1)}
          />
          <ActionButton
            label="↓"
            title={t('menuAdmin.moveDown')}
            disabled={busy || index === siblings.length - 1}
            onClick={() => moveTo(index + 1)}
          />
          <ActionButton
            label={entry.isEnabled ? t('menuAdmin.hide') : t('menuAdmin.show')}
            title={entry.isEnabled ? t('menuAdmin.hide') : t('menuAdmin.show')}
            disabled={busy}
            onClick={() =>
              run(async () => {
                await setMenuItemVisibility(entry.id, !entry.isEnabled);
              })
            }
          />
          <ActionButton
            label={t('menuAdmin.rename')}
            title={t('menuAdmin.rename')}
            disabled={busy}
            onClick={() => {
              const typed = window.prompt(t('menuAdmin.renamePrompt'), name)?.trim();

              if (typed) {
                // The name in the language on the screen: renamed in Arabic, an entry kept
                // its Arabic name and quietly lost its English one.
                const arabic = i18n.language === 'ar';

                run(async () => {
                  await updateMenuItem(entry.id, {
                    label: arabic ? entry.label : typed,
                    route: entry.route,
                    labelArabic: arabic ? typed : entry.labelArabic,
                    icon: entry.icon,
                    requiredPermission: entry.requiredPermission,
                  });
                });
              }
            }}
          />
        </>
      )}
      {may('delete') && (
        <ActionButton
          label={t('menuAdmin.delete')}
          title={
            entry.isSystem ? t('menuAdmin.systemCannotDelete') : t('menuAdmin.delete')
          }
          disabled={busy || entry.isSystem}
          danger
          onClick={() => {
            if (!window.confirm(t('menuAdmin.deleteConfirm', { name }))) return;

            run(async () => {
              await deleteMenuItem(entry.id);
            });
          }}
        />
      )}
    </div>
  );

  const dropClass = isTargetOfDrop
    ? dragTarget?.position === 'before'
      ? 'border-t-2 border-t-accent bg-accent/5'
      : dragTarget?.position === 'after'
        ? 'border-b-2 border-b-accent bg-accent/5'
        : 'ring-2 ring-accent ring-inset bg-accent/10'
    : '';

  return (
    <Fragment>
      <tr
        draggable={!busy && may('edit')}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={clsx(
          'border-t border-line transition-all duration-150',
          !entry.isEnabled && 'opacity-50',
          isDraggingThis && 'opacity-30 bg-surface-2 border-dashed border-accent',
          dropClass,
        )}
      >
        {/* Drag Handle */}
        <td className="hidden w-10 px-2 py-2 text-center sm:table-cell">
          {may('edit') && (
            <div
              title={t('menuAdmin.drag')}
              className="flex items-center justify-center cursor-grab active:cursor-grabbing text-ink-muted hover:text-accent p-1 rounded transition"
            >
              <IconGrip className="size-4" />
            </div>
          )}
        </td>

        {/* Menu Label & Hierarchy */}
        <td
          className="px-3 py-2"
          style={{ paddingInlineStart: `${0.75 + depth * 1.5}rem` }}
        >
          <div className="flex items-center gap-2">
            {hasChildren && (
              <button
                type="button"
                onClick={() => toggleCollapse(entry.id)}
                className="p-0.5 text-ink-muted hover:text-ink transition"
                title={t(isCollapsed ? 'menuAdmin.expand' : 'menuAdmin.collapse')}
                aria-label={t(isCollapsed ? 'menuAdmin.expand' : 'menuAdmin.collapse')}
                aria-expanded={!isCollapsed}
              >
                <IconChevron
                  className={clsx(
                    'size-3.5 transition-transform duration-150',
                    !isCollapsed && 'rotate-90',
                  )}
                />
              </button>
            )}

            <span className="flex flex-wrap items-baseline gap-2">
              <span
                className={clsx(
                  'font-medium',
                  isHeading ? 'text-ink font-semibold' : 'text-ink',
                  !entry.isEnabled && 'line-through text-ink-muted',
                )}
              >
                {name}
              </span>
              <span className="font-mono text-[11px] text-ink-subtle">{entry.code}</span>
              {entry.isSystem && (
                <span className="rounded bg-surface-3 px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
                  {t('menuAdmin.system')}
                </span>
              )}
            </span>
          </div>
          <div className="mt-1.5 md:hidden">{destination}</div>
          <div className="mt-2 sm:hidden">{actions}</div>
        </td>

        {/* Route / Heading Badge */}
        <td className="hidden px-3 py-2 text-ink-muted md:table-cell">{destination}</td>

        {/* Required Permission */}
        <td className="hidden px-3 py-2 text-xs text-ink-muted lg:table-cell">
          {entry.requiredPermission ? (
            <span className="font-mono text-[11px]">{entry.requiredPermission}</span>
          ) : (
            <span className="text-ink-subtle italic">{t('menuAdmin.everyone')}</span>
          )}
        </td>

        {/* Actions */}
        <td className="hidden px-3 py-2 text-end sm:table-cell">{actions}</td>
      </tr>

      {!isCollapsed &&
        entry.children.map((child, childIndex) => (
          <EntryRows
            key={child.id}
            entry={child}
            siblings={entry.children}
            index={childIndex}
            parentId={entry.id}
            depth={depth + 1}
            busy={busy}
            search={menuItemAnswers(entry, search) ? '' : search}
            collapsedIds={collapsedIds}
            toggleCollapse={toggleCollapse}
            draggedId={draggedId}
            dragTarget={dragTarget}
            setDraggedId={setDraggedId}
            setDragTarget={setDragTarget}
            onDropOnItem={onDropOnItem}
            run={run}
          />
        ))}
    </Fragment>
  );
}

function ActionButton({
  label,
  title,
  disabled,
  danger = false,
  onClick,
}: {
  readonly label: string;
  readonly title: string;
  readonly disabled: boolean;
  readonly danger?: boolean;
  readonly onClick: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        'rounded-md border px-2 py-1 text-xs font-medium whitespace-nowrap transition duration-150 active:scale-95 disabled:pointer-events-none disabled:opacity-40',
        danger
          ? 'border-red-200 text-red-700 hover:bg-red-50 dark:border-red-500/30 dark:text-red-400 dark:hover:bg-red-500/10'
          : 'border-line text-ink-muted hover:border-line-strong hover:bg-surface-3 hover:text-ink',
      )}
    >
      {label}
    </button>
  );
}

function AddEntryForm({
  busy,
  onCreate,
}: {
  readonly busy: boolean;
  readonly onCreate: (code: string, label: string, route: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [route, setRoute] = useState('');

  return (
    <form
      className="toolbar"
      onSubmit={(event) => {
        event.preventDefault();

        if (!code.trim() || !label.trim()) {
          return;
        }

        onCreate(code.trim(), label.trim(), route.trim());
        setCode('');
        setLabel('');
        setRoute('');
      }}
    >
      <label className="field">
        <span className="field-label">{t('menuAdmin.code')}</span>
        <input
          value={code}
          onChange={(event) => setCode(event.target.value)}
          placeholder="custom.my-link"
          className="field-input"
        />
      </label>

      <label className="field">
        <span className="field-label">{t('menuAdmin.label')}</span>
        <input
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          className="field-input"
        />
      </label>

      <label className="field">
        <span className="field-label">{t('menuAdmin.routeOptional')}</span>
        <input
          value={route}
          onChange={(event) => setRoute(event.target.value)}
          placeholder="/accounting/day-book"
          className="field-input"
        />
      </label>

      <button type="submit" disabled={busy} className="btn-primary">
        {t('menuAdmin.add')}
      </button>
    </form>
  );
}
