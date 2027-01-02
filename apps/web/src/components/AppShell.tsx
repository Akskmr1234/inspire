import { Suspense, useEffect, useId, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import * as Dialog from '@radix-ui/react-dialog';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import i18next from '@/i18n';
import { fetchMenu, labelFor, type Menu, type MenuEntry } from '@/lib/menu';
import { prefetchScreens } from '@/lib/screens';
import { applyPrimaryDefaults } from '@/lib/primaryDefaults';
import { matchBooksTax } from '@/lib/matchBooks';
import { useSettings } from '@/stores/settings';
import { ReportSkeleton } from '@/components/ReportFrame';
import { currentDisplayName, type ApiError } from '@/lib/api';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { HeadingSlotProvider, useHeadingSlot } from '@/components/PageHeading';
import { CommandPalette, opensPalette } from '@/components/CommandPalette';
import { NavFlyout, onMouse, useNavFlyout } from '@/components/NavFlyout';
import { KeyboardShortcuts } from '@/components/KeyboardShortcuts';
import { BranchSwitcher } from '@/components/BranchSwitcher';
import { FirmSwitcher, useCurrentWorkplace } from '@/components/FirmSwitcher';
import { WorkplaceSwitcher } from '@/components/WorkplaceSwitcher';
import { SHOW_SHORTCUTS_EVENT } from '@/lib/shortcuts';
import { menuChosen, OPEN_MENU_EVENT } from '@/lib/shell';
import { isLogo } from '@/lib/branding';
import { showFavicon } from '@/lib/favicon';
import { DEFAULT_SIDEBAR, fetchMyTheme } from '@/lib/themes';
import { useSession, type Language, type Theme } from '@/stores/session';
import { brand } from '@/lib/brand';
import {
  IconArrowRight,
  IconChevron,
  IconClose,
  IconLogout,
  IconMenu,
  IconKeyboard,
  IconMoon,
  IconSun,
  headingIconFor,
  iconFor,
} from '@/components/icons';
import { useStepBack } from '@/lib/stepBack';

/** Below this width the sidebar is a drawer rather than a column. */
const DESKTOP = '(min-width: 1024px)';

/** Wide enough for the full sidebar and the full bar beside a list's own columns. */
const WIDE = '(min-width: 1280px)';

/** Where this browser remembers whether the sidebar was folded to its icons. */
const SIDEBAR_KEY = 'erp.sidebar.collapsed';

/** Where this browser remembers which menu sections were left open. */
const OPEN_GROUPS_KEY = 'erp.sidebar.open';

function readOpenGroups(): ReadonlySet<string> {
  try {
    const stored = localStorage.getItem(OPEN_GROUPS_KEY);
    const parsed: unknown = stored ? JSON.parse(stored) : [];

    return new Set(
      Array.isArray(parsed) ? parsed.filter((c) => typeof c === 'string') : [],
    );
  } catch {
    return new Set();
  }
}

function writeOpenGroups(open: ReadonlySet<string>): void {
  try {
    localStorage.setItem(OPEN_GROUPS_KEY, JSON.stringify([...open]));
  } catch {
    // Storage switched off: the sections simply start closed next time.
  }
}

/** Where this browser remembers which headings inside a section were opened or closed. */
const SECTIONS_KEY = 'erp.sidebar.sections';

function readSections(): Readonly<Record<string, boolean>> {
  try {
    const stored = localStorage.getItem(SECTIONS_KEY);
    const parsed: unknown = stored ? JSON.parse(stored) : {};

    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? Object.fromEntries(
          Object.entries(parsed).filter(
            (pair): pair is [string, boolean] => typeof pair[1] === 'boolean',
          ),
        )
      : {};
  } catch {
    return {};
  }
}

function writeSection(code: string, open: boolean): void {
  try {
    localStorage.setItem(
      SECTIONS_KEY,
      JSON.stringify({ ...readSections(), [code]: open }),
    );
  } catch {
    // Storage switched off: the heading simply starts as it would have next time.
  }
}

/** Whether the entry, or anything beneath it, is the screen on show. */
function holdsRoute(entry: MenuEntry, pathname: string): boolean {
  if (
    entry.route &&
    (pathname === entry.route || pathname.startsWith(`${entry.route}/`))
  ) {
    return true;
  }

  return entry.children.some((child) => holdsRoute(child, pathname));
}

/** Every route the menu links to, at any depth. */
function routesOf(entries: readonly MenuEntry[]): string[] {
  return entries.flatMap((entry) => [
    ...(entry.route ? [entry.route] : []),
    ...routesOf(entry.children),
  ]);
}

/**
 * Whether a link should match its own route only: when another link in the menu sits
 * beneath it and is the screen on show. Preferences is /settings, but /settings/users
 * is Users' - without this both read as the page open.
 */
export function yieldsToDeeper(
  route: string,
  pathname: string,
  routes: readonly string[],
): boolean {
  return routes.some(
    (other) =>
      other !== route &&
      other.startsWith(`${route}/`) &&
      (pathname === other || pathname.startsWith(`${other}/`)),
  );
}

/**
 * Whether the sidebar starts as a rail of icons.
 *
 * What the user last chose, where they chose; otherwise folded below 1280px. On a
 * 1024px tablet the full sidebar took a quarter of the screen and left the lists
 * three-quarters of a width they were already too wide for, so every grid scrolled
 * sideways and every heading in the bar was cut to a few letters.
 */
function initialCollapsed(): boolean {
  try {
    const stored = localStorage.getItem(SIDEBAR_KEY);

    if (stored !== null) {
      return stored === 'true';
    }
  } catch {
    // Storage switched off: fall back to the width.
  }

  return typeof window.matchMedia === 'function' && !window.matchMedia(WIDE).matches;
}

/**
 * The application chrome: the navigation, a header carrying the theme and language
 * switches, and an outlet for the active screen.
 *
 * The navigation is one component in two modes rather than two components. On a wide
 * screen it is a column that can be narrowed to icons; below `lg` the same markup
 * becomes a drawer over a backdrop, because a 240px column on a 390px phone leaves
 * no room for the ledger it is there to open. Writing it twice would mean every menu
 * change had to be made in both, and one of them would drift.
 *
 * Layout uses logical properties throughout - `ms`/`me`, `start`/`end` - rather than
 * left and right, so switching to Arabic mirrors the whole interface without a second
 * stylesheet.
 */
/**
 * One Back button for every screen, in the top bar: the previous screen when the
 * browser has one within the app, otherwise the dashboard. Hidden on the
 * dashboard, which has nowhere to go back to.
 */
function BackButton(): React.JSX.Element | null {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const stepBack = useStepBack();
  const { pathname } = useLocation();

  if (pathname === '/' || pathname === '' || pathname === '/dashboard') return null;

  const back = (): void => stepBack(() => navigate('/dashboard'));

  return (
    <button
      type="button"
      onClick={back}
      className="btn-icon"
      aria-label={t('nav.back')}
      title={t('nav.back')}
    >
      <IconArrowRight className="size-5 rotate-180 rtl:rotate-0" />
    </button>
  );
}

/** How soon the firm's settings are asked for again where the server did not answer. */
const SETTINGS_RETRY_MS = 10_000;

export function AppShell(): React.JSX.Element {
  const { t } = useTranslation();
  const location = useLocation();

  // Once signed in, fetch the rest of the screens behind the one on show. See
  // `prefetchScreens`.
  useEffect(() => prefetchScreens(), []);

  // And read the firm's settings over this browser's copy, so every counter works to
  // the same setup, then fill its defaults with the Primary records where none is set.
  // See `useSettings.hydrate`, `applyPrimaryDefaults` and `matchBooksTax`.
  useEffect(() => {
    let open = true;
    let timer: number | undefined;
    const read = async (): Promise<void> => {
      const answered = await useSettings.getState().hydrate();
      // Signed out while it was on its way: whoever comes next asks for themselves.
      if (!open) return;
      if (answered) {
        await Promise.all([applyPrimaryDefaults(), matchBooksTax()]);
      } else {
        timer = window.setTimeout(() => void read(), SETTINGS_RETRY_MS);
      }
    };
    void read();

    return () => {
      open = false;
      window.clearTimeout(timer);
    };
  }, []);

  // And the theme the person's role, branch or firm chose for them: the colour and text
  // size over the application's own, and light or dark unless they picked one themselves.
  // Kept for the next visit, so it is there from the first paint. See src/lib/themes.ts.
  useEffect(() => {
    void fetchMyTheme()
      .then((theme) => useSession.getState().applyAssignedTheme(theme))
      .catch(() => undefined);
  }, []);
  // The firm's logo in the browser tab, the product's icon where it has none.
  const firmLogo = useSession((state) => state.logo);
  useEffect(() => showFavicon(isLogo(firmLogo) ? firmLogo : null), [firmLogo]);
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // How the menu down the side is coloured, as the person's theme says. See index.css.
  const sidebar = useSession((state) => state.sidebar);
  // The bar carries the active screen's title. See `PageHeading` for the half of
  // this that lives at the other end.
  const { slot, setElement, occupied } = useHeadingSlot();
  const {
    displayName,
    tenantCode,
    mustChangePassword,
    theme,
    language,
    setTheme,
    setLanguage,
    signOut,
  } = useSession();

  // The menu is data, not code: it is fetched once a session begins and rendered as
  // it comes back. Kept fresh for a working session rather than refetched on every
  // navigation, because it changes when an administrator edits it and not otherwise.
  const menu = useQuery<Menu, ApiError>({
    queryKey: ['menu'],
    queryFn: fetchMenu,
    staleTime: 5 * 60 * 1000,
  });

  // Navigating closes the drawer. Leaving it open over the screen the user has just
  // asked for is the single most common way an off-canvas menu annoys people.
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  /*
    Ctrl-K, or Cmd-K on a Mac, opens the palette.

    Registered on the window rather than on a focused element, because the whole
    point is that it works wherever you are - inside a field as well, where the
    browser would otherwise take Ctrl-K for its own web search. See `opensPalette`.
  */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (opensPalette(event)) {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // A window that leaves the sidebar in view - a sale, which holds itself when the menu
  // is used - sits beside it, so it is told how wide the sidebar is.
  useEffect(() => {
    document.documentElement.style.setProperty(
      '--app-sidebar-width',
      collapsed ? '4.5rem' : '16rem',
    );
  }, [collapsed]);

  // Asked for by a window that covers the menu button in the bar.
  useEffect(() => {
    const open = (): void => setDrawerOpen(true);

    window.addEventListener(OPEN_MENU_EVENT, open);
    return () => window.removeEventListener(OPEN_MENU_EVENT, open);
  }, []);

  // A drawer that survives a rotation to landscape would sit as a permanent overlay
  // beside the sidebar it duplicates, so crossing into desktop width dismisses it.
  useEffect(() => {
    const query = window.matchMedia(DESKTOP);
    const onChange = (event: MediaQueryListEvent): void => {
      if (event.matches) {
        setDrawerOpen(false);
      }
    };

    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  // Escape, the scroll lock and the focus handling are Radix's, in the drawer
  // component below — it mounts only while the drawer is open, so its own
  // mount and unmount are the drawer's lifetime.

  const changeLanguage = async (next: Language): Promise<void> => {
    setLanguage(next);
    await i18next.changeLanguage(next);
  };

  const toggleCollapsed = (): void =>
    setCollapsed((value) => {
      try {
        localStorage.setItem(SIDEBAR_KEY, String(!value));
      } catch {
        // Remembered for this visit only.
      }

      return !value;
    });

  // The drawer is never folded: it is opened to be read, and a rail of icons on a
  // phone is a menu nobody can tell the entries of apart.
  const navigation = (folded: boolean): React.JSX.Element => (
    <Navigation
      menu={menu}
      language={language}
      collapsed={folded}
      onNavigate={() => {
        setDrawerOpen(false);
        menuChosen();
      }}
    />
  );

  return (
    <div className="app-shell flex min-h-dvh bg-canvas">
      {/*
        Off-screen until focused, then the first thing Tab reaches. Without it a
        keyboard user walks the entire navigation tree — thirty-odd links — before
        arriving at the report they opened, on every single navigation.

        Parked off the top edge with a transform rather than hidden with `sr-only`
        and revealed with `focus:not-sr-only`. That pairing works only while
        Tailwind happens to emit its `position` utility after `not-sr-only`: the two
        rules have identical specificity, so source order decides, and if it ever
        flips the link reverts to `position: static` and shoves the whole layout
        down the moment it takes focus. A transform cannot collide with anything —
        the element is always fixed, always laid out the same, and simply slides
        into view.
      */}
      <a
        href="#main"
        className="no-print fixed start-3 top-3 z-[60] -translate-y-24 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white shadow-float transition-transform duration-200 focus:translate-y-0"
      >
        {t('nav.skipToContent')}
      </a>

      {/*
        The desktop column. Hidden rather than unmounted below `lg` so its scroll
        position and any future expanded state survive a trip through a narrow
        viewport.
      */}
      <aside
        data-sidebar={sidebar ?? DEFAULT_SIDEBAR}
        className={clsx(
          'app-sidebar no-print sticky top-0 hidden h-dvh shrink-0 flex-col border-e border-line lg:flex',
          'glass transition-[width] duration-300 ease-out',
          collapsed ? 'w-[4.5rem]' : 'w-64',
        )}
      >
        <Brand collapsed={collapsed} />
        {navigation(collapsed)}

        <button
          type="button"
          onClick={toggleCollapsed}
          className="flex items-center gap-2 border-t border-line px-4 py-3 text-xs font-medium text-ink-muted transition hover:bg-surface-3 hover:text-ink"
          aria-label={collapsed ? t('nav.expandSidebar') : t('nav.collapseSidebar')}
        >
          <IconChevron
            className={clsx(
              'size-4 shrink-0 transition-transform duration-300',
              // Points the way it will move. Mirrored under Arabic, where "back"
              // is the other direction.
              collapsed ? 'rotate-0 rtl:rotate-180' : 'rotate-180 rtl:rotate-0',
            )}
          />
          {!collapsed && <span>{t('nav.collapseSidebar')}</span>}
        </button>
      </aside>

      {drawerOpen && (
        <NavDrawer onClose={() => setDrawerOpen(false)}>{navigation(false)}</NavDrawer>
      )}

      <KeyboardShortcuts />

      {paletteOpen && (
        <CommandPalette
          menu={menu.data}
          language={language}
          onClose={() => setPaletteOpen(false)}
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/*
          Sticky, so the theme switch and the sign-out stay reachable at the bottom
          of a four-thousand-row stock ledger.

          Its parts unfold by its own width (`@…/bar`), not the window's: the sidebar
          beside it is 256px open and a quarter of that folded, and what is left is what
          there is to share with the screen's title.
        */}
        <header className="app-topbar @container/bar no-print sticky top-0 z-30 flex min-h-14 flex-wrap items-center gap-2 border-b border-line px-3 py-1 glass sm:gap-3 sm:px-4">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="btn-icon lg:hidden"
            aria-label={t('nav.openMenu')}
            aria-expanded={drawerOpen}
          >
            <IconMenu />
          </button>
          <BackButton />

          {/*
            The wordmark rides in the header only where the sidebar is not showing
            it — and only until a screen puts its own name there, because on a 390px
            phone "Inspire ERP" and "Cheque register" cannot both have the bar, and
            the second is the one saying where the user is.
          */}
          {!occupied && (
            <span className="hidden truncate text-sm font-semibold text-ink sm:inline lg:hidden">
              {t('app.name')}
            </span>
          )}

          {/*
            Where the active screen puts its title, subtitle and the one control
            that belongs beside them — portalled in from wherever it renders its
            `PageHeading`, and left empty by anything that does not name itself.

            Nothing of the shell's own goes inside: React places a portal's children
            by appending them, so a node holding both would have the two sets
            fighting over the same positions.
          */}
          {/*
            On a phone the screen keeps its title in the page, so the slot stands
            aside and the controls take the width: where the session works, then
            search and the profile.
          */}
          <div
            ref={setElement}
            className="app-heading-slot flex flex-1 items-center gap-2 max-sm:hidden"
          />

          <div className="app-topbar-controls flex min-w-0 items-center gap-1.5 max-sm:flex-1 max-sm:justify-end sm:ms-auto sm:flex-wrap sm:gap-2">
            {/* One button where two pickers would leave the title no room, and the two
                themselves from a laptop's bar up. */}
            <WorkplaceSwitcher className="max-sm:flex-1 sm:w-36 @[46rem]/bar:w-44 @[62rem]/bar:hidden" />

            {/*
              The palette's own doorway. A shortcut nobody is told about is a
              shortcut nobody uses, and a button is also the only way to reach it
              on a phone, where there is no Ctrl to hold.
            */}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label={t('palette.open')}
              title={t('palette.open')}
              className="app-search-trigger inline-flex h-9 shrink-0 items-center gap-2 rounded-lg border border-line bg-surface-2/80 px-2.5 text-xs text-ink-muted transition duration-150 hover:border-line-strong hover:bg-surface-3 hover:text-ink active:scale-95 @[92rem]/bar:w-56 @[92rem]/bar:justify-between"
            >
              <span className="flex items-center gap-2">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.8}
                  strokeLinecap="round"
                  aria-hidden="true"
                  className="size-4 shrink-0 text-ink-subtle"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="m20 20-3.6-3.6" />
                </svg>
                <span className="hidden text-xs text-ink-muted @[92rem]/bar:inline">
                  {t('palette.searchModule')}
                </span>
              </span>
              <kbd className="hidden rounded border border-line bg-surface px-1.5 py-0.5 font-sans text-[0.65rem] font-semibold tracking-wide text-ink-muted @[80rem]/bar:inline">
                {t('palette.shortcut')}
              </kbd>
            </button>

            {/*
              User profile trigger and menu. In a narrow bar the menu it opens carries
              the theme, the language and signing out, because the bar cannot hold those
              as well as the screen's own title and button: at 360px they pushed the
              button under themselves and slid the whole page sideways, and on a 768px
              tablet they cut every title to a few letters and sat on top of the screen's
              own button. A laptop's holds them, but not the user's name as well.
            */}
            <div className="app-context-switchers hidden @[62rem]/bar:contents">
              <FirmSwitcher />
              <BranchSwitcher />
            </div>

            <UserProfileDropdown
              displayName={displayName}
              tenantCode={tenantCode}
              theme={theme}
              language={language}
              onThemeChange={setTheme}
              onLanguageChange={(next) => void changeLanguage(next)}
              onSignOut={() => void signOut()}
            />

            <div className="hidden items-center gap-2 @[62rem]/bar:flex">
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event(SHOW_SHORTCUTS_EVENT))}
                className="btn-icon"
                aria-label={t('shortcuts.title')}
                title={`${t('shortcuts.title')} (Alt+/)`}
              >
                <IconKeyboard className="size-[18px]" />
              </button>
              <ThemeSwitch theme={theme} onChange={setTheme} />

              {/* On a small laptop its room goes to the names of the firm and the branch, and
                  the profile's panel has it instead. */}
              <div className="hidden @[70rem]/bar:block">
                <Switch<Language>
                  value={language}
                  options={[
                    ['en', 'EN'],
                    ['ar', 'ع'],
                  ]}
                  onChange={(next) => void changeLanguage(next)}
                  label={t('common.language')}
                />
              </div>

              {/*
                Flex rather than the grid `.btn-icon` uses: that class centres a single
                glyph in a square, and a second child in the same grid cell column
                stacks under the first instead of sitting beside it.
              */}
              <button
                type="button"
                onClick={() => void signOut()}
                className="btn-icon text-ink-muted hover:bg-surface-3 hover:text-red-600 dark:hover:text-red-400"
                aria-label={t('nav.signOut')}
                title={t('nav.signOut')}
              >
                <IconLogout />
              </button>
            </div>
          </div>
        </header>

        {mustChangePassword && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
            {t('common.mustChangePassword')}
          </div>
        )}

        {/*
          `min-w-0` matters more than it looks: without it a wide table inside the
          outlet sets this column's minimum width and pushes the whole page into a
          horizontal scroll, instead of scrolling inside its own container.
        */}
        <main
          id="main"
          data-route={location.pathname}
          tabIndex={-1}
          className="min-w-0 flex-1 p-3 outline-none sm:p-4 lg:p-6"
        >
          {/*
              1920px was too generous: at that width a report's own header spans the
              monitor and its columns drift apart until the figures stop relating to
              their labels. 1600 still holds every table this application has, and
              the wide ones scroll inside their own container anyway.
            */}
          <div className="mx-auto w-full max-w-[100rem]">
            <PrintedFirm />
            {/*
              Inside the shell, not around it: a screen that throws should leave the
              navigation and the header standing so the user can go somewhere else.
              Keyed on the path so walking away from the broken screen clears it.
            */}
            <ErrorBoundary resetKey={location.pathname}>
              {/*
                Only the screens need the slot, so only they are given it — and a
                screen that throws takes its heading out of the bar with it, rather
                than leaving the bar naming a page that is no longer there.
              */}
              <HeadingSlotProvider value={slot}>
                {/*
                  Its own boundary, inside the shell. The one in `App` sits outside
                  the shell, so a screen whose code was still downloading took the
                  menu and the header down with it and put a blank skeleton where
                  the whole application had been — the delay after a click was the
                  menu vanishing. Here only the content area waits.
                */}
                <Suspense
                  fallback={
                    <div className="page">
                      <ReportSkeleton rows={5} />
                    </div>
                  }
                >
                  <Outlet />
                </Suspense>
              </HeadingSlotProvider>
            </ErrorBoundary>
          </div>
        </main>
      </div>
    </div>
  );
}

/**
 * The signed-in user's menu: who they are, their profile, and — on a phone, where the
 * bar has no room for them — the theme, the language and signing out.
 *
 * The trigger is the avatar alone until the bar has room to spare. A name truncated to
 * three letters says less than the initials do, and the width it took was the screen's
 * own title's.
 */
function UserProfileDropdown({
  displayName,
  tenantCode,
  theme,
  language,
  onThemeChange,
  onLanguageChange,
  onSignOut,
}: {
  readonly displayName: string | null;
  readonly tenantCode: string | null;
  readonly theme: Theme;
  readonly language: Language;
  readonly onThemeChange: (next: Theme) => void;
  readonly onLanguageChange: (next: Language) => void;
  readonly onSignOut: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (event: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const effectiveName = displayName || currentDisplayName() || t('profile.user');
  const initials = initialsOf(effectiveName);

  const go = (path: string): void => {
    setOpen(false);
    navigate(path);
  };

  const item =
    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-ink transition hover:bg-surface-2 hover:text-brand-600 sm:text-xs';

  return (
    <div ref={containerRef} className="app-profile relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={`${effectiveName} - ${t('profile.title')}`}
        title={effectiveName}
        className={clsx(
          'flex items-center gap-2 rounded-full border border-line/80 bg-surface-2/90 p-0.5 text-xs font-medium transition duration-150 hover:border-line-strong hover:bg-surface-3 active:scale-95 @[80rem]/bar:rounded-lg @[80rem]/bar:px-2.5 @[80rem]/bar:py-1.5',
          open && 'border-brand-500 bg-surface-3 ring-2 ring-brand-500/20 shadow-xs',
        )}
      >
        <span className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-600 to-indigo-700 text-[11px] font-bold text-white shadow-xs @[80rem]/bar:size-6 @[80rem]/bar:text-[10px]">
          {initials}
          <span className="absolute -bottom-0.5 -end-0.5 size-2 rounded-full border-2 border-surface bg-emerald-500" />
        </span>
        <span className="hidden max-w-44 truncate font-semibold text-ink @[80rem]/bar:inline">
          {effectiveName}
        </span>
        <IconChevron
          className={clsx(
            'hidden size-3.5 text-ink-muted transition-transform duration-200 @[80rem]/bar:block',
            open && 'rotate-180',
          )}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute end-0 top-full z-50 mt-2 w-72 max-w-[calc(100vw-1.5rem)] rounded-xl border border-line bg-surface p-2 shadow-float animate-pop outline-none"
        >
          <div className="flex items-center gap-3 border-b border-line px-2 pb-3 pt-1.5">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-sm font-bold text-white shadow-raised">
              {initials}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-ink">{effectiveName}</p>
              {tenantCode && (
                <p className="truncate text-xs text-ink-muted">{tenantCode}</p>
              )}
            </div>
          </div>

          <div className="py-1">
            <button type="button" onClick={() => go('/profile')} className={item}>
              <IconPerson className="size-4 text-ink-muted" />
              <span>{t('profile.myProfile')}</span>
            </button>
            <button
              type="button"
              onClick={() => go('/profile?tab=security')}
              className={item}
            >
              <IconPadlock className="size-4 text-ink-muted" />
              <span>{t('changePassword.title')}</span>
            </button>
          </div>

          {/*
            The switches the bar shows beside the avatar where it is wide enough - the
            language's a little later than the theme's. Below that the bar is the screen's
            title and its button, and these are rows here with a word each, which a thumb
            finds more easily than two glyphs anyway.
          */}
          <div className="space-y-2 border-t border-line px-2.5 py-2.5 @[70rem]/bar:hidden">
            <div className="flex items-center justify-between gap-3 @[62rem]/bar:hidden">
              <span className="text-sm font-medium text-ink">{t('common.theme')}</span>
              <Switch<Theme>
                value={theme}
                options={[
                  ['light', t('profile.light')],
                  ['dark', t('profile.dark')],
                ]}
                onChange={onThemeChange}
                label={t('common.theme')}
              />
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium text-ink">{t('common.language')}</span>
              <Switch<Language>
                value={language}
                options={[
                  ['en', 'English'],
                  ['ar', 'العربية'],
                ]}
                onChange={onLanguageChange}
                label={t('common.language')}
              />
            </div>
          </div>

          <div className="border-t border-line pt-1">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onSignOut();
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-red-600 dark:text-red-400 transition hover:bg-red-50 hover:text-red-700 sm:text-xs dark:hover:bg-red-950/30"
            >
              <IconLogout className="size-4" />
              <span>{t('nav.signOut')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Up to two initials for an avatar: the first letters of the first two words. */
function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');
  return letters || name.slice(0, 2).toUpperCase() || '?';
}

function IconPerson(props: { readonly className?: string }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
      className={props.className}
    >
      <circle cx="12" cy="8" r="5" />
      <path d="M20 21a8 8 0 0 0-16 0" />
    </svg>
  );
}

function IconPadlock(props: { readonly className?: string }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      aria-hidden="true"
      className={props.className}
    >
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

/**
 * The navigation as a drawer, with the backdrop that dismisses it.
 *
 * A component of its own rather than markup inline in the shell, because it is
 * mounted only while open — so its own mount and unmount are the drawer opening and
 * closing, which is what `Dialog.Root open` reads.
 *
 * A sheet is a dialog: it takes the screen, the page behind it should not be
 * reachable while it is there, Escape should shut it and focus should come back to
 * whatever opened it. All of that is Radix's now rather than a hundred lines here.
 */
function NavDrawer({
  onClose,
  children,
}: {
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const { t } = useTranslation();
  const displayName = useSession((s) => s.displayName);
  const sidebar = useSession((s) => s.sidebar);
  const effectiveName = displayName || currentDisplayName() || t('profile.user');
  const drawerInitials = initialsOf(effectiveName);

  return (
    <Dialog.Root open onOpenChange={(next) => !next && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="no-print fixed inset-0 z-50 animate-fade-in bg-slate-950/50 backdrop-blur-[2px] lg:hidden" />

        <Dialog.Content
          aria-describedby={undefined}
          data-sidebar={sidebar ?? DEFAULT_SIDEBAR}
          className="app-sidebar no-print fixed inset-y-0 start-0 z-50 flex w-[17rem] max-w-[85vw] animate-sheet-in flex-col border-e border-line bg-surface shadow-float outline-none lg:hidden"
        >
          <Dialog.Title className="sr-only">{t('nav.menu')}</Dialog.Title>

          {/* The brand takes the room the button leaves it, whatever the logo's shape. */}
          <div className="flex items-center border-b border-line pe-2">
            <div className="min-w-0 flex-1">
              <Brand collapsed={false} />
            </div>
            <Dialog.Close className="btn-icon" aria-label={t('nav.closeMenu')}>
              <IconClose />
            </Dialog.Close>
          </div>
          {children}

          {/* Mobile Profile Footer Link */}
          <div className="mt-auto border-t border-line p-3">
            <NavLink
              to="/profile"
              onClick={() => {
                onClose();
                menuChosen();
              }}
              className="flex items-center gap-3 rounded-xl border border-line bg-surface-2 p-2.5 transition hover:bg-surface-3"
            >
              <span className="relative flex size-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-700 text-xs font-bold text-white shadow-xs">
                {drawerInitials}
                <span className="absolute -bottom-0.5 -end-0.5 size-2 rounded-full border-2 border-surface bg-emerald-500" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-ink">{effectiveName}</p>
                <p className="truncate text-[11px] text-ink-muted">
                  {t('profile.myProfile')}
                </p>
              </div>
            </NavLink>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** Whose books a printed screen is from, over its title: the menu says it on screen. */
function PrintedFirm(): React.JSX.Element | null {
  const arabic = useSession((state) => state.language) === 'ar';
  const { firm } = useCurrentWorkplace();

  return firm ? (
    <p dir="auto" className="print-only print-firm">
      {(arabic && firm.nameArabic) || firm.name}
    </p>
  ) : null;
}

/**
 * The tallest the logo stands at the top of the menu when it has the width to itself, in
 * `rem` so it follows the text size. The same as `max-h-20`.
 */
const MENU_LOGO_HEIGHT = 5;

function Brand({ collapsed }: { readonly collapsed: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  // Whose books are open, at the top of the menu. The firm's logo alone, by default,
  // as large as the menu's width allows: a logo is the firm's name already. Where the
  // firm asks for it in its preferences, its name sits beside a smaller logo with the
  // branch underneath. With no logo, the product's own mark - or, named, the firm's
  // initials.
  const logo = useSession((state) => state.logo);
  const language = useSession((state) => state.language);
  const showName = useSettings((state) => state.showFirmNameInMenu);
  const { firm, branch } = useCurrentWorkplace();
  // The logo's width over its height, once it has loaded: what decides how it is laid out.
  const [ratio, setRatio] = useState<number | null>(null);
  const arabic = language === 'ar';
  const firmName = firm ? (arabic && firm.nameArabic) || firm.name : null;
  const branchName = branch ? (arabic && branch.nameArabic) || branch.name : null;
  // Laid out by the preference alone, so the name arriving moves nothing.
  const named = showName;
  const title = firmName ?? t('app.name');
  const hasLogo = isLogo(logo);
  // A branch named like its firm says nothing the line above has not.
  const branchLine =
    branchName && branchName.trim().toLowerCase() !== firmName?.trim().toLowerCase()
      ? branchName
      : null;
  const measure = (event: React.SyntheticEvent<HTMLImageElement>): void => {
    const { naturalWidth, naturalHeight } = event.currentTarget;
    setRatio(naturalWidth && naturalHeight ? naturalWidth / naturalHeight : null);
  };
  const tile =
    'shrink-0 rounded-xl bg-white object-contain shadow-xs ring-1 ring-black/5';
  const monogram = (size: string): React.JSX.Element => (
    <div
      aria-hidden
      className={clsx(
        'relative grid shrink-0 place-items-center rounded-xl bg-gradient-to-br from-brand-500 via-brand-600 to-brand-700 font-bold text-white shadow-xs ring-1 ring-white/20',
        size,
      )}
    >
      {named && firmName ? initialsOf(firmName) : brand.initials}
    </div>
  );

  if (collapsed) {
    return (
      <div
        className="app-brand flex h-16 shrink-0 items-center justify-center px-2"
        title={title}
      >
        {hasLogo ? (
          <img src={logo} alt={title} className={clsx(tile, 'size-11 p-1')} />
        ) : (
          monogram('size-11 text-sm')
        )}
      </div>
    );
  }

  if (hasLogo && !named) {
    // The whole width of the menu, and no taller than reads comfortably: a wide logo
    // spans the menu, a square one stands at full height, a small one is drawn up to
    // the same size rather than left at its own.
    return (
      <div className="app-brand flex shrink-0 items-center px-4 py-3">
        <img
          src={logo}
          alt={title}
          onLoad={measure}
          style={
            ratio
              ? {
                  aspectRatio: String(ratio),
                  width: `min(100%, ${(MENU_LOGO_HEIGHT * ratio).toFixed(2)}rem)`,
                }
              : undefined
          }
          className={clsx(tile, 'h-auto max-h-20 max-w-full p-1.5')}
        />
      </div>
    );
  }

  const wide = ratio !== null && ratio > 1.25;

  // The name goes under a logo that leaves it too little room beside it.
  return (
    <div className="app-brand flex min-h-[4.5rem] shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
      {hasLogo ? (
        <img
          src={logo}
          // The name is written out beside it, so it is read once.
          alt=""
          onLoad={measure}
          className={clsx(tile, 'p-1', wide ? 'h-14 w-auto max-w-[7rem]' : 'size-14')}
        />
      ) : (
        monogram('size-12 text-base')
      )}
      <div className="min-w-[5.5rem] flex-1">
        <p className="line-clamp-2 text-[15px] leading-snug font-bold tracking-tight break-words text-ink">
          {named ? (firmName ?? '') : t('app.name')}
        </p>
        {named ? (
          branchLine && (
            <p className="mt-0.5 truncate text-xs text-ink-muted">{branchLine}</p>
          )
        ) : (
          <span className="app-brand-badge mt-1 inline-block rounded bg-brand-500/10 px-1 py-0.5 text-[9px] font-bold text-brand-600 uppercase tracking-wider dark:bg-brand-500/20 dark:text-brand-300">
            PRO
          </span>
        )}
      </div>
    </div>
  );
}

function Navigation({
  menu,
  language,
  collapsed,
  onNavigate,
}: {
  readonly menu: ReturnType<typeof useQuery<Menu, ApiError>>;
  readonly language: string;
  readonly collapsed: boolean;
  readonly onNavigate: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(readOpenGroups);

  // The section holding the screen on show opens with it - and only it - so arriving
  // from a link or the palette shows that section's entries and folds the rest away.
  const activeGroup = menu.data?.items.find((entry) => holdsRoute(entry, pathname))?.code;

  useEffect(() => {
    if (activeGroup) {
      setOpen((current) =>
        current.size === 1 && current.has(activeGroup) ? current : new Set([activeGroup]),
      );
    }
  }, [activeGroup]);

  // One section open at a time: opening Masters folds Sales, Purchase and the rest,
  // so only the chosen menu's entries are listed.
  const toggle = (code: string): void => {
    flyout.close();
    setOpen((current) => {
      const next = current.has(code) ? new Set<string>() : new Set([code]);

      writeOpenGroups(next);
      return next;
    });
  };

  // A folded section pointed at lays its screens out in a panel beside the sidebar.
  const flyout = useNavFlyout();
  const flown = flyout.anchor
    ? menu.data?.items.find((entry) => entry.code === flyout.anchor?.code)
    : undefined;

  return (
    <nav
      className="flex-1 space-y-0.5 overflow-y-auto overscroll-contain p-2"
      onScroll={flyout.close}
    >
      {/*
        A skeleton rather than the word "Loading". The menu is the same handful of
        rows every time, so holding its shape means the screen does not jump when it
        lands.
      */}
      {menu.isPending &&
        !collapsed &&
        Array.from({ length: 7 }, (_, index) => (
          <div key={index} className="flex items-center gap-2.5 px-3 py-2">
            <span className="skeleton size-[18px] rounded" />
            <span
              className="skeleton h-3 rounded"
              style={{ width: `${55 + ((index * 13) % 35)}%` }}
            />
          </div>
        ))}

      {menu.isError && !collapsed && (
        <p className="px-3 py-2 text-xs text-red-600 dark:text-red-400">
          {t('nav.menuUnavailable')}
        </p>
      )}

      {menu.data?.items.map((entry) =>
        // Pointing at a section lays its screens out beside the sidebar, open or folded,
        // and whether the sidebar is wide or narrow.
        collapsed && !entry.route ? (
          <CollapsedGroup
            key={entry.id}
            entry={entry}
            language={language}
            active={entry.code === activeGroup}
            flown={flyout.anchor?.code === entry.code}
            onHover={(element) => flyout.hover(entry.code, element)}
            onShow={(element) =>
              flyout.anchor?.code === entry.code
                ? flyout.close()
                : flyout.show(entry.code, element)
            }
            onLeave={flyout.leave}
          />
        ) : !entry.route ? (
          <SidebarGroup
            key={entry.id}
            entry={entry}
            language={language}
            open={open.has(entry.code)}
            active={entry.code === activeGroup}
            flown={flyout.anchor?.code === entry.code}
            onToggle={() => toggle(entry.code)}
            onNavigate={onNavigate}
            onHover={(element) => flyout.hover(entry.code, element)}
            onLeave={flyout.leave}
          />
        ) : (
          <SidebarEntry
            key={entry.id}
            entry={entry}
            language={language}
            collapsed={collapsed}
            onNavigate={onNavigate}
          />
        ),
      )}

      {flown && flyout.anchor && (
        <NavFlyout
          entry={flown}
          anchor={flyout.anchor}
          language={language}
          onKeep={flyout.keep}
          onLeave={flyout.leave}
          onNavigate={() => {
            flyout.close();
            onNavigate();
          }}
        />
      )}
    </nav>
  );
}

/**
 * A top-level section of the narrow sidebar: its own icon, its screens laid out beside it
 * when pointed at or clicked, rather than every screen's icon down the sidebar with no
 * name to tell them apart.
 */
function CollapsedGroup({
  entry,
  language,
  active,
  flown,
  onHover,
  onShow,
  onLeave,
}: {
  readonly entry: MenuEntry;
  readonly language: string;
  readonly active: boolean;
  readonly flown: boolean;
  readonly onHover: (element: HTMLElement) => void;
  readonly onShow: (element: HTMLElement) => void;
  readonly onLeave: () => void;
}): React.JSX.Element {
  const Icon = headingIconFor(entry.icon, entry.code);
  const label = labelFor(entry, language);

  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-haspopup="true"
      aria-expanded={flown}
      {...onMouse(onHover, onLeave)}
      onClick={(event) => onShow(event.currentTarget)}
      className={clsx(
        'nav-group justify-center px-0',
        active && 'nav-group-active',
        flown && 'nav-group-flown',
      )}
    >
      <Icon />
    </button>
  );
}

/**
 * A top-level section of the menu - Masters, Sales, Reports - folded to one line
 * until it is opened.
 *
 * Every screen in the firm sits under one of a handful of sections, and listing all
 * of them at once made a column longer than any screen it sat beside. Folded, the
 * sections read as a table of contents; each remembers being opened in this browser.
 */
function SidebarGroup({
  entry,
  language,
  open,
  active,
  flown,
  onToggle,
  onNavigate,
  onHover,
  onLeave,
}: {
  readonly entry: MenuEntry;
  readonly language: string;
  readonly open: boolean;
  readonly active: boolean;
  /** Whether its panel is showing beside the sidebar. */
  readonly flown: boolean;
  readonly onToggle: () => void;
  readonly onNavigate: () => void;
  readonly onHover: (element: HTMLElement) => void;
  readonly onLeave: () => void;
}): React.JSX.Element {
  const Icon = headingIconFor(entry.icon, entry.code);

  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        {...onMouse(onHover, onLeave)}
        aria-expanded={open}
        className={clsx(
          'nav-group',
          active && 'nav-group-active',
          flown && 'nav-group-flown',
        )}
      >
        <Icon />
        <span className="flex-1 truncate text-start">{labelFor(entry, language)}</span>
        <IconChevron
          className={clsx(
            'size-3.5 shrink-0 transition-transform duration-150 rtl:-scale-x-100',
            open && 'rotate-90 rtl:-rotate-90',
          )}
        />
      </button>
      {open && (
        <div className="nav-group-body">
          {entry.children.map((child) => (
            <SidebarEntry
              key={child.id}
              entry={child}
              language={language}
              collapsed={false}
              onNavigate={onNavigate}
              depth={1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * One menu entry and everything beneath it.
 *
 * Recursive because the menu is a tree of arbitrary depth - the specification allows
 * an administrator to create their own groups, so two levels is a guess rather than a
 * limit. An entry with a route is a link; one without is a heading that labels the
 * entries under it.
 *
 * The server has already removed anything the user cannot reach, so there is no
 * filtering here. Nothing arrives that should not be shown.
 */
function SidebarEntry({
  entry,
  language,
  collapsed,
  onNavigate,
  depth = 0,
}: {
  readonly entry: MenuEntry;
  readonly language: string;
  readonly collapsed: boolean;
  readonly onNavigate: () => void;
  readonly depth?: number;
}): React.JSX.Element {
  const label = labelFor(entry, language);
  const Icon = iconFor(entry.icon, entry.route);
  const { pathname } = useLocation();
  const menu = useQueryClient().getQueryData<Menu>(['menu']);
  const end =
    entry.route !== null &&
    entry.route !== undefined &&
    yieldsToDeeper(entry.route, pathname, routesOf(menu?.items ?? []));

  // The links of a section and of a group inside it share one line of icons: the
  // group's caption says what they belong to, so setting them in as well put them
  // half a step out of line with their neighbours. Only a third level - a group
  // inside a group - is set in, on the logical start edge so Arabic indents from the
  // right. Withdrawn when collapsed, where there is no room to spend on hierarchy. An
  // empty object rather than undefined: the project compiles with
  // exactOptionalPropertyTypes, which treats "explicitly undefined" and "absent" as
  // different things.
  const indent: React.CSSProperties =
    !collapsed && depth > 2
      ? { paddingInlineStart: `${0.75 + (depth - 2) * 0.75}rem` }
      : {};

  const children = entry.children.map((child) => (
    <SidebarEntry
      key={child.id}
      entry={child}
      language={language}
      collapsed={collapsed}
      onNavigate={onNavigate}
      depth={depth + 1}
    />
  ));

  if (!entry.route) {
    // A heading inside a section - Product, Ledger and General under Masters - folds and
    // unfolds its own entries, each on its own. See `SidebarSection`.
    if (!collapsed && depth > 0) {
      return (
        <SidebarSection entry={entry} label={label} active={holdsRoute(entry, pathname)}>
          {children}
        </SidebarSection>
      );
    }

    return (
      <div className="space-y-0.5">
        {/*
          A heading is hidden rather than abbreviated when the sidebar is collapsed:
          one letter of "Accounts reports" tells a reader nothing, while the icons of
          the links beneath it still do. A hairline stands in for it instead, so the
          groups stay visibly separate.
        */}
        {collapsed ? (
          <hr className="mx-3 my-2 border-line" />
        ) : (
          <p className={depth > 0 ? 'nav-subheading' : 'nav-heading'}>{label}</p>
        )}
        {children}
      </div>
    );
  }

  return (
    <div className="space-y-0.5">
      <NavLink
        to={entry.route}
        end={end}
        onClick={onNavigate}
        title={collapsed ? label : undefined}
        style={indent}
        className={({ isActive }) =>
          clsx(
            'nav-link',
            isActive && 'nav-link-active',
            collapsed && 'justify-center px-0',
          )
        }
      >
        <Icon />
        {!collapsed && <span className="truncate">{label}</span>}
      </NavLink>
      {children}
    </div>
  );
}

/**
 * A heading inside a section, folding its own entries away: Product, Ledger and General
 * under Masters each show or hide theirs, independently of one another.
 *
 * Remembered in this browser, each on its own. One never touched starts open where it
 * holds the screen on show and closed otherwise, and arriving at a screen inside a closed
 * one opens it, so the link to where you are is never folded out of sight.
 */
function SidebarSection({
  entry,
  label,
  active,
  children,
}: {
  readonly entry: MenuEntry;
  readonly label: string;
  readonly active: boolean;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const id = useId();
  const [open, setOpen] = useState(() => readSections()[entry.code] ?? active);

  useEffect(() => {
    if (active) setOpen(true);
  }, [active]);

  const toggle = (): void =>
    setOpen((current) => {
      writeSection(entry.code, !current);
      return !current;
    });

  return (
    <div className="space-y-0.5">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={id}
        className="nav-subheading nav-subheading-toggle w-full"
      >
        <span className="flex-1 truncate text-start">{label}</span>
        <IconChevron
          className={clsx(
            'size-3.5 shrink-0 transition-transform duration-150 rtl:-scale-x-100',
            open && 'rotate-90 rtl:-rotate-90',
          )}
        />
      </button>
      <div id={id} hidden={!open} className="space-y-0.5">
        {children}
      </div>
    </div>
  );
}

/**
 * The theme switch.
 *
 * A single button that toggles rather than a pair that selects. There are two themes,
 * so a two-option segmented control spends twice the width to say the same thing, and
 * the glyph showing what you will get if you press it is the clearer affordance.
 */
function ThemeSwitch({
  theme,
  onChange,
}: {
  readonly theme: Theme;
  readonly onChange: (next: Theme) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const next = theme === 'dark' ? 'light' : 'dark';

  return (
    <button
      type="button"
      onClick={() => onChange(next)}
      className="btn-icon relative overflow-hidden"
      aria-label={t('common.theme')}
      title={t('common.theme')}
    >
      {/*
        Both glyphs are rendered and one is rotated out, so the change is a movement
        the eye can follow rather than a swap it can only notice afterwards.
      */}
      <IconSun
        className={clsx(
          'absolute size-[18px] transition-all duration-300',
          theme === 'dark'
            ? 'rotate-90 scale-0 opacity-0'
            : 'rotate-0 scale-100 opacity-100',
        )}
      />
      <IconMoon
        className={clsx(
          'absolute size-[18px] transition-all duration-300',
          theme === 'dark'
            ? 'rotate-0 scale-100 opacity-100'
            : '-rotate-90 scale-0 opacity-0',
        )}
      />
    </button>
  );
}

/**
 * A segmented control.
 *
 * The selected segment is marked by a panel that slides between positions rather than
 * by recolouring each button, so the selection reads as one thing moving. The segments are
 * all as wide as the longest, which is what lets one panel cover any of them.
 */
function Switch<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  readonly value: T;
  readonly options: readonly (readonly [T, string])[];
  readonly onChange: (next: T) => void;
  readonly label: string;
}): React.JSX.Element {
  const index = Math.max(
    options.findIndex(([option]) => option === value),
    0,
  );

  return (
    <div
      role="group"
      aria-label={label}
      className="relative grid auto-cols-fr grid-flow-col rounded-lg border border-line bg-surface-2 p-0.5"
    >
      <span
        aria-hidden="true"
        className="absolute inset-y-0.5 rounded-md bg-brand-600 shadow-xs transition-[inset-inline-start] duration-300 ease-out"
        style={{
          width: `calc((100% - 0.25rem) / ${options.length})`,
          // Offset with a logical property rather than a translate. `translateX` is
          // a physical axis and would send the marker off the wrong end under
          // Arabic; `inset-inline-start` already means "from the reading edge", so
          // the same expression is correct in both directions.
          insetInlineStart: `calc(0.125rem + ${index} * ((100% - 0.25rem) / ${options.length}))`,
        }}
      />

      {options.map(([option, glyph]) => (
        <button
          key={option}
          type="button"
          onClick={() => onChange(option)}
          aria-pressed={value === option}
          className={clsx(
            'relative z-10 min-w-8 rounded-md px-2 py-1 text-xs font-semibold transition-colors duration-200',
            value === option ? 'text-white' : 'text-ink-muted hover:text-ink',
          )}
        >
          {glyph}
        </button>
      ))}
    </div>
  );
}
