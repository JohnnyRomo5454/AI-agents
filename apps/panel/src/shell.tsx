import { useEffect, useState, type ReactNode } from "react";
import { call } from "./api/client.ts";
import { useT, type Lang } from "./i18n/index.tsx";
import { Link } from "./router.tsx";
import { ExpiredAccounts } from "./screens/accounts.tsx";
import { ChangePassword } from "./screens/password.tsx";
import { useMe } from "./session.tsx";
import { Icon } from "./ui/icons.tsx";

const SCREENS = ["", "inbox", "documents", "knowledge", "agents", "calls", "costs", "settings"] as const;

export function LanguagePicker() {
  const { t, lang, setLang } = useT();
  return (
    <label className="language">
      <span className="sr-only">{t.app.language}</span>
      <select value={lang} onChange={(event) => setLang(event.target.value as Lang)}>
        <option value="en">English</option>
        <option value="es">Español</option>
      </select>
    </label>
  );
}

export function Shell({ screen, onLeave, children }: { screen: string; onLeave: () => void; children: ReactNode }) {
  const { t } = useT();
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [isChanging, setChanging] = useState(false);
  const isOwner = me.permissions.includes("admin");
  useEffect(() => setOpen(false), [screen]);
  const leave = (): void => {
    // Whether or not the server answers, this browser forgets.
    void call("POST /v1/panel/logout").finally(onLeave);
  };
  return (
    <div className="shell">
      <a className="skip-link" href="#content">
        {t.app.skip}
      </a>
      <header className="topbar">
        <button type="button" className="icon-button" aria-label={open ? t.app.closeMenu : t.app.menu} aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? "close" : "menu"} />
        </button>
        <strong>{me.businessName}</strong>
      </header>
      <nav className={open ? "sidebar open" : "sidebar"} aria-label={t.app.menu}>
        <div className="brand">
          <span className="logo" aria-hidden="true">
            {me.businessName.slice(0, 1)}
          </span>
          <span>
            <strong>{me.businessName}</strong>
            <small>{t.app.name}</small>
          </span>
        </div>
        <ul>
          {SCREENS.filter((name) => name !== "settings" || isOwner).map((name) => {
            const key = name === "" ? "home" : name;
            return (
              <li key={name}>
                <Link to={`/${name}`} aria-current={screen === name ? "page" : undefined}>
                  <Icon name={key} />
                  {t.nav[key]}
                </Link>
              </li>
            );
          })}
        </ul>
        <div className="sidebar-foot">
          <p className="who">
            <strong>{me.name}</strong>
            <small>{me.role === null ? "" : t.roles[me.role]}</small>
          </p>
          <LanguagePicker />
          <button type="button" className="link-button" onClick={() => setChanging(true)}>
            {t.app.changePassword}
          </button>
          <button type="button" className="link-button" onClick={leave}>
            {t.app.switchBusiness}
          </button>
          <button type="button" className="link-button" onClick={leave}>
            {t.app.logOut}
          </button>
        </div>
      </nav>
      <main id="content" tabIndex={-1}>
        {!me.permissions.includes("write") && (
          <p className="banner info" role="status">
            <Icon name="lock" size={14} /> {t.common.readOnly}
          </p>
        )}
        <ExpiredAccounts />
        {children}
      </main>
      {isChanging && <ChangePassword onClose={() => setChanging(false)} />}
    </div>
  );
}
