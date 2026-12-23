import { create } from 'zustand';
import * as api from '@/lib/api';
import { deploymentTheme, resolveThemeDefault } from '@/lib/theme';
import {
  ASSIGNED_MODE_KEY,
  ASSIGNED_SIDEBAR_KEY,
  applyThemeCss,
  isSidebarStyle,
  rememberThemeCss,
  themeCss,
  type EffectiveTheme,
  type SidebarStyle,
  type ThemeMode,
} from '@/lib/themes';
import { listMyFirms } from '@/lib/firms';
import { settleSettings, useSettings } from '@/stores/settings';

export type Theme = 'light' | 'dark';
export type Language = 'en' | 'ar';

interface SessionState {
  /** `unreachable` where the server could not be asked whether there is a session. */
  readonly status: 'unknown' | 'unreachable' | 'signedOut' | 'signedIn';
  /**
   * Whether the session ended under a screen that is still open - the password was
   * changed, or it stood too long. The person signs in again over it and carries on.
   */
  readonly lapsed: boolean;
  /**
   * Whether the person signed out themselves, rather than the session lapsing: then
   * whoever signs in next starts at home, not on the screen the last person left open.
   */
  readonly endedByUser: boolean;
  readonly displayName: string | null;
  readonly tenantCode: string | null;
  readonly mustChangePassword: boolean;
  /** The user's first sign-in: their email address and name are still to be given. */
  readonly mustCompleteProfile: boolean;
  readonly permissions: ReadonlySet<string>;
  readonly theme: Theme;
  /**
   * The theme the person's role, branch or firm chose for them, as the server last said;
   * null until it has. Their own light or dark, where they picked one, is over its mode.
   */
  readonly assignedTheme: EffectiveTheme | null;
  /** Whether the person picked light or dark for themselves on this device. */
  readonly ownTheme: boolean;
  /** How the side menu is coloured for the person; null for the application's own. */
  readonly sidebar: SidebarStyle | null;
  /** The logo of the firm the person works in, as an image data URL; null for none. */
  readonly logo: string | null;
  readonly language: Language;

  restore: () => Promise<void>;
  /**
   * Signs in with a password. Returns the second-factor challenge where one is still
   * needed; the sign-in then finishes with {@link completeSignIn}.
   */
  signIn: (
    userName: string,
    password: string,
    tenantCode: string,
    /** A firm's code, where the code typed was a firm's: that firm opens once signed in. */
    firmCode?: string | null,
  ) => Promise<api.MfaChallenge | null>;
  /** Finishes a sign-in whose second factor has passed. */
  completeSignIn: (auth: api.AuthenticationResponse, tenantCode: string) => Promise<void>;
  /**
   * Takes a session that ended up again, with the password of whoever's it was. The
   * screen stays as it is, in the firm it was opened in.
   */
  signInAgain: (password: string) => Promise<api.MfaChallenge | null>;
  /** Puts the question away; the next thing the server refuses brings it back. */
  dismissLapse: () => void;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  /** Completes a first sign-in, and carries on signed in. */
  completeProfile: (body: api.CompleteProfileBody) => Promise<void>;
  signOut: () => Promise<void>;
  setTheme: (theme: Theme) => void;
  /** Applies the theme the person's role, branch or firm chose for them. */
  applyAssignedTheme: (theme: EffectiveTheme) => void;
  /** Drops the person's own light or dark, so the one chosen for them applies. */
  followAssignedTheme: () => void;
  /**
   * Shows a company's colour, and its light or dark unless the person picked their own
   * on this device, on the sign-in page; null for the application's own. Not kept:
   * signing in puts the person's own theme over it.
   */
  showBranding: (
    branding: { readonly accent: string | null; readonly mode: ThemeMode | null } | null,
  ) => void;
  setDefaultTheme: (theme: Theme) => void;
  setDisplayName: (displayName: string) => void;
  setLanguage: (language: Language) => void;
  /**
   * Whether the user holds a permission, for hiding actions they cannot perform.
   *
   * A convenience, never a security boundary: every endpoint checks for itself.
   * Hiding a button the server would refuse is courtesy; relying on the hiding
   * to enforce the rule would mean anyone with the developer tools could bypass
   * it.
   */
  can: (permissionCode: string) => boolean;
}

/**
 * What the API returns for a role holding every permission.
 *
 * A super administrator's permission list is `["*"]`, not all several hundred
 * codes. Any check that only tested set membership would therefore report false
 * for every specific permission and hide the entire interface from the most
 * privileged user in the system.
 */
const WILDCARD_PERMISSION = '*';

const THEME_KEY = 'erp.theme';
const DEFAULT_THEME_KEY = 'erp.defaultTheme';
const LANGUAGE_KEY = 'erp.language';

function prefersDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function readOwnTheme(): Theme | null {
  try {
    const userStored = localStorage.getItem(THEME_KEY);
    return userStored === 'light' || userStored === 'dark' ? userStored : null;
  } catch {
    return null;
  }
}

/**
 * The theme to show: the person's own choice, then the one their role, branch or firm
 * chose (see src/lib/themes.ts), then the firm's from before there were themes, then the
 * deployment's. index.html makes the same decision before the first paint.
 */
function readTheme(): Theme {
  const own = readOwnTheme();
  if (own) {
    return own;
  }

  const assigned = localStorage.getItem(ASSIGNED_MODE_KEY);
  if (assigned === 'light' || assigned === 'dark') {
    return assigned;
  }
  if (assigned === 'system') {
    return prefersDark() ? 'dark' : 'light';
  }

  const defaultStored = localStorage.getItem(DEFAULT_THEME_KEY);
  if (defaultStored === 'light' || defaultStored === 'dark') {
    return defaultStored;
  }

  const firm = useSettings.getState().firmTheme;
  if (firm !== '') {
    return firm;
  }

  return resolveThemeDefault(deploymentTheme, prefersDark());
}

/** The side menu's colouring chosen for the person at their last visit. */
function readSidebar(): SidebarStyle | null {
  try {
    const stored = localStorage.getItem(ASSIGNED_SIDEBAR_KEY);
    return isSidebarStyle(stored) ? stored : null;
  } catch {
    return null;
  }
}

/** Keeps, or forgets, the side menu's colouring chosen for the person. */
function rememberSidebar(sidebar: SidebarStyle | null): void {
  try {
    if (sidebar) localStorage.setItem(ASSIGNED_SIDEBAR_KEY, sidebar);
    else localStorage.removeItem(ASSIGNED_SIDEBAR_KEY);
  } catch {
    // Storage refused: the colouring still applies for this visit.
  }
}

const LOGO_KEY = 'erp.firmLogo';

/** The logo of the firm the person worked in at their last visit. */
function readLogo(): string | null {
  try {
    const stored = localStorage.getItem(LOGO_KEY);
    return stored?.startsWith('data:image/') ? stored : null;
  } catch {
    return null;
  }
}

/** Keeps, or forgets, the logo of the firm the person works in, for the next visit. */
function rememberLogo(logo: string | null): void {
  try {
    if (logo) localStorage.setItem(LOGO_KEY, logo);
    else localStorage.removeItem(LOGO_KEY);
  } catch {
    // Storage full or refused: the logo still shows once the server has answered.
  }
}

/** Keeps, or forgets, the mode chosen for the person, for readTheme and the next visit. */
function rememberAssignedMode(mode: EffectiveTheme['mode']): void {
  try {
    if (mode) localStorage.setItem(ASSIGNED_MODE_KEY, mode);
    else localStorage.removeItem(ASSIGNED_MODE_KEY);
  } catch {
    // Storage refused: the mode still applies for this visit.
  }
}

/**
 * Takes off whatever theme was chosen for the last person signed in here, so the next
 * one - on a shared counter - does not open in it.
 */
function forgetAssignedTheme(): void {
  rememberAssignedMode(null);
  rememberSidebar(null);
  rememberLogo(null);
  rememberThemeCss('');
  applyThemeCss('');
}

/**
 * Sets the default theme across the entire application for all users and workstations.
 * Persists to erp.defaultTheme, erp.theme, and erp.settings, and synchronizes
 * across all active browser tabs via BroadcastChannel.
 */
export function setDefaultAppTheme(theme: Theme): void {
  try {
    localStorage.setItem(DEFAULT_THEME_KEY, theme);
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Storage quota or restriction fallback.
  }

  // Through the settings store rather than written into its storage by hand, so the
  // default reaches the firm's shared copy and every other workstation with it.
  useSettings.getState().update({ firmTheme: theme });

  withThemeTransition(() => applyPresentation(theme, useSession.getState().language));
  useSession.setState({ theme });

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('erp.theme.sync');
      channel.postMessage({ theme });
      channel.close();
    }
  } catch {
    // BroadcastChannel unsupported fallback.
  }
}

function readLanguage(): Language {
  return localStorage.getItem(LANGUAGE_KEY) === 'ar' ? 'ar' : 'en';
}

/** Applies the theme and the text direction to the document element. */
export function applyPresentation(theme: Theme, language: Language): void {
  const root = document.documentElement;

  // The class, not a media query: the stylesheet declares a `dark` custom variant
  // bound to this class, so every `dark:` utility in the application keys off what
  // is toggled here rather than off the operating system's setting.
  root.classList.toggle('dark', theme === 'dark');
  root.lang = language;

  // Arabic is written right to left. Setting dir on <html> is what makes the
  // whole layout mirror, which is why the styles use logical properties
  // (start/end) rather than left/right throughout.
  root.dir = language === 'ar' ? 'rtl' : 'ltr';
}

/** How long the cross-fade in the stylesheet runs for. */
const THEME_FADE_MS = 300;

let fadeTimer: number | undefined;

/**
 * Cross-fades the whole document across a theme change.
 *
 * The transition lives on a class that is added for the length of the change and
 * then taken off again, rather than sitting permanently on every element. Left in
 * place it would also animate the ordinary hover and focus colours — a row that
 * takes a quarter of a second to acknowledge the pointer feels broken — and it
 * would put a transition on every cell of a four-thousand-row ledger for the
 * benefit of a switch pressed twice a day.
 */
function withThemeTransition(apply: () => void): void {
  const root = document.documentElement;

  // Honoured here as well as in the stylesheet: this path adds a class rather than
  // declaring a transition, so the media query in the CSS never sees it.
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    apply();
    return;
  }

  root.classList.add('theme-switching');
  apply();

  window.clearTimeout(fadeTimer);
  fadeTimer = window.setTimeout(
    () => root.classList.remove('theme-switching'),
    THEME_FADE_MS,
  );
}

/**
 * The firm whose code the person signed in with, until the sign-in finishes - after a
 * second factor, where there is one.
 */
let firmAskedFor: string | null = null;

/**
 * Opens the firm whose code the person signed in with, and one of its branches they may
 * work in, over the default the device or their settings would choose. Where they may
 * not work in it, the default stands: the code chose the company, and they work in it.
 */
async function openFirmAskedFor(): Promise<void> {
  const code = firmAskedFor?.trim().toUpperCase();
  firmAskedFor = null;
  if (!code) return;

  try {
    const granted = api.sessionFirmIds();
    const firm = (await listMyFirms()).find(
      (candidate) =>
        candidate.code.toUpperCase() === code && granted.includes(candidate.firmId),
    );
    if (!firm) return;

    const branches = api.sessionBranchIds();
    const branch =
      firm.branches.find((candidate) => branches.includes(candidate.branchId))
        ?.branchId ?? null;
    api.chooseFirm(firm.firmId, branch);
  } catch {
    // The firms could not be read: the session opens where it would have.
  }
}

/**
 * What the person may do. A refusal is an answer - nothing yet, as for somebody who has
 * to change their password first - but no answer is none: taken for one, it would leave
 * them signed in to an application that lets them do nothing.
 */
async function readPermissions(): Promise<readonly string[]> {
  try {
    return await api.fetchPermissions();
  } catch (cause) {
    if (api.unanswered(cause)) throw cause;
    return [];
  }
}

export const useSession = create<SessionState>((set, get) => ({
  status: 'unknown',
  lapsed: false,
  endedByUser: false,
  displayName: api.getStoredDisplayName(),
  tenantCode: api.getStoredTenantCode(),
  mustChangePassword: false,
  mustCompleteProfile: false,
  permissions: new Set<string>(),
  theme: readTheme(),
  assignedTheme: null,
  ownTheme: readOwnTheme() !== null,
  sidebar: readSidebar(),
  logo: readLogo(),
  language: readLanguage(),

  restore: async () => {
    let restored = false;
    let permissions: readonly string[] = [];

    try {
      restored = await api.restoreSession();
      if (restored) permissions = await readPermissions();
    } catch {
      set({ status: 'unreachable' });
      return;
    }

    if (!restored) {
      set({
        status: 'signedOut',
        displayName: null,
        mustChangePassword: false,
        mustCompleteProfile: false,
      });
      return;
    }

    const tenantCode = api.getStoredTenantCode();
    const displayName = api.currentDisplayName() || get().displayName;

    set({
      status: 'signedIn',
      displayName,
      tenantCode,
      mustChangePassword: api.currentPasswordChangeRequired(),
      mustCompleteProfile: api.currentProfileCompletionRequired(),
      permissions: new Set(permissions),
    });

    // In the background, fetch user profile to ensure display name is accurate and up to date
    void api
      .fetchCurrentUserProfile()
      .then((profile) => {
        if (profile?.displayName) {
          set({ displayName: profile.displayName });
          try {
            localStorage.setItem('erp.displayName', profile.displayName);
          } catch {
            // Storage quota fallback.
          }
        }
      })
      .catch(() => undefined);
  },

  signIn: async (userName, password, tenantCode, firmCode = null) => {
    firmAskedFor = firmCode;
    const auth = await api.login(userName, password, tenantCode);
    if (auth.mfa) return auth.mfa;

    await get().completeSignIn(auth, tenantCode);
    return null;
  },

  signInAgain: async (password) => {
    const tenantCode = get().tenantCode ?? '';
    const auth = await api.login(api.currentUserName() ?? '', password, tenantCode);
    if (auth.mfa) return auth.mfa;

    await get().completeSignIn(auth, tenantCode);
    return null;
  },

  dismissLapse: () => set({ lapsed: false }),

  completeSignIn: async (auth, tenantCode) => {
    // What is on the screen belongs to the firm it was opened in.
    if (!get().lapsed) {
      api.applyDefaultSelection();
      await openFirmAskedFor();
    }
    const permissions = await readPermissions();
    const displayName = auth.displayName || api.currentDisplayName() || '';

    set({
      status: 'signedIn',
      lapsed: false,
      endedByUser: false,
      displayName,
      tenantCode: tenantCode || api.getStoredTenantCode(),
      mustChangePassword: auth.mustChangePassword,
      mustCompleteProfile: auth.mustCompleteProfile === true,
      permissions: new Set(permissions),
    });
  },

  completeProfile: async (body) => {
    const auth = await api.completeProfile(body);
    const permissions = await api.fetchPermissions().catch(() => [...get().permissions]);

    try {
      localStorage.setItem('erp.displayName', auth.displayName);
    } catch {
      // Storage quota fallback.
    }

    set({
      displayName: auth.displayName,
      mustChangePassword: auth.mustChangePassword,
      mustCompleteProfile: auth.mustCompleteProfile === true,
      permissions: new Set(permissions),
    });
  },

  changePassword: async (currentPassword, newPassword) => {
    await api.changePassword(currentPassword, newPassword);
    api.clearSession();
    forgetAssignedTheme();
    applyPresentation(readTheme(), get().language);

    set({
      theme: readTheme(),
      assignedTheme: null,
      sidebar: null,
      logo: null,
      status: 'signedOut',
      lapsed: false,
      endedByUser: true,
      displayName: null,
      tenantCode: null,
      mustChangePassword: false,
      permissions: new Set<string>(),
    });
  },

  signOut: async () => {
    // A setting changed a moment ago still goes out as this person's.
    await settleSettings();
    await api.logout();
    forgetAssignedTheme();
    applyPresentation(readTheme(), get().language);

    set({
      theme: readTheme(),
      assignedTheme: null,
      sidebar: null,
      logo: null,
      status: 'signedOut',
      lapsed: false,
      endedByUser: true,
      displayName: null,
      tenantCode: null,
      mustChangePassword: false,
      permissions: new Set<string>(),
    });
  },

  setTheme: (theme) => {
    localStorage.setItem(THEME_KEY, theme);
    withThemeTransition(() => applyPresentation(theme, get().language));
    set({ theme, ownTheme: true });
  },

  applyAssignedTheme: (assigned) => {
    rememberAssignedMode(assigned.mode);

    const sidebar = isSidebarStyle(assigned.sidebar) ? assigned.sidebar : null;
    rememberSidebar(sidebar);

    const css = themeCss(assigned.accent ?? null, assigned.textSize ?? null);
    applyThemeCss(css);
    rememberThemeCss(css);

    const logo = assigned.logo?.startsWith('data:image/') ? assigned.logo : null;
    rememberLogo(logo);

    const theme = readTheme();
    if (theme !== get().theme) {
      withThemeTransition(() => applyPresentation(theme, get().language));
    }

    set({ assignedTheme: assigned, theme, sidebar, logo });
  },

  showBranding: (branding) => {
    // Faded across, as a change of theme is: the form's colours go with the band's.
    const css = themeCss(branding?.accent ?? null, null);
    if ((document.getElementById('erp-theme')?.textContent ?? '') !== css) {
      withThemeTransition(() => applyThemeCss(css));
    }

    const mode = branding?.mode ?? null;
    const theme: Theme =
      readOwnTheme() ??
      (mode === 'light' || mode === 'dark'
        ? mode
        : mode === 'system'
          ? prefersDark()
            ? 'dark'
            : 'light'
          : readTheme());

    if (theme !== get().theme) {
      withThemeTransition(() => applyPresentation(theme, get().language));
    }

    set({ theme });
  },

  followAssignedTheme: () => {
    try {
      localStorage.removeItem(THEME_KEY);
    } catch {
      // Storage refused: nothing was kept to drop.
    }

    const theme = readTheme();
    withThemeTransition(() => applyPresentation(theme, get().language));
    set({ theme, ownTheme: false });
  },

  setDefaultTheme: (theme) => {
    setDefaultAppTheme(theme);
  },

  setDisplayName: (displayName) => {
    try {
      localStorage.setItem('erp.displayName', displayName);
    } catch {
      // Storage quota fallback.
    }
    set({ displayName });
  },

  setLanguage: (language) => {
    localStorage.setItem(LANGUAGE_KEY, language);
    applyPresentation(get().theme, language);
    set({ language });
  },

  can: (permissionCode) => {
    const held = get().permissions;
    return held.has(WILDCARD_PERMISSION) || held.has(permissionCode);
  },
}));

api.onSessionEnded(() => {
  if (useSession.getState().status === 'signedIn') useSession.setState({ lapsed: true });
});

// Cross-tab theme synchronization listener
if (typeof window !== 'undefined') {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('erp.theme.sync');
      channel.onmessage = (event: MessageEvent<{ theme?: Theme }>) => {
        const theme = event.data?.theme;
        if (theme === 'light' || theme === 'dark') {
          const current = useSession.getState().theme;
          if (theme !== current) {
            withThemeTransition(() =>
              applyPresentation(theme, useSession.getState().language),
            );
            useSession.setState({ theme });
          }
        }
      };
    }
  } catch {
    // Unsupported fallback.
  }
}
