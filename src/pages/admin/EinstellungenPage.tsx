import { NavLink, Outlet } from 'react-router-dom';
import { SeitenRahmen } from '../../components/SeitenRahmen';

interface SubNavItem { to: string; label: string; end?: boolean }

const subNav: SubNavItem[] = [
  { to: '/einstellungen/auftraggeber', label: 'Auftraggeber' },
  { to: '/einstellungen/preislisten',  label: 'Preislisten' },
  { to: '/einstellungen/fahrer',       label: 'Fahrer' },
  { to: '/einstellungen/postfaecher',  label: 'E-Mail-Postfächer' },
  { to: '/einstellungen/vorschlaege',  label: 'Adressen / Vorschläge' },
  { to: '/einstellungen/gutschriften', label: 'Gutschriften' },
  { to: '/einstellungen/manuelle-empfaenger', label: 'Manuelle Empfänger' },
  { to: '/einstellungen/brief-vorlagen', label: 'Brief-Vorlagen' },
  { to: '/einstellungen/email-vorlagen', label: 'E-Mail-Vorlagen', end: false },
  { to: '/einstellungen/firmendaten', label: 'Firmendaten (Rechnungen)' },
  { to: '/einstellungen/erechnung-export', label: 'E-Rechnungen exportieren' },
  { to: '/einstellungen/erechnung-test', label: 'E-Rechnung (Test)' },
  { to: '/einstellungen/diagnose', label: 'Diagnose' },
];

export function EinstellungenPage() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold text-maja-navy">Einstellungen</h1>
        <p className="text-sm text-maja-muted">
          Stammdaten verwalten: Auftraggeber, Preislisten und Fahrer.
        </p>
      </div>

      <nav className="border-b border-maja-navy/10">
        <ul className="flex flex-wrap gap-1">
          {subNav.map((item) => (
            <li key={item.to}>
              <NavLink
                to={item.to}
                end={item.end ?? true}
                className={({ isActive }) =>
                  `inline-block rounded-t-lg px-4 py-2 text-sm font-medium transition ${
                    isActive
                      ? 'border-b-2 border-maja-navy bg-white text-maja-navy'
                      : 'text-maja-muted hover:bg-maja-light hover:text-maja-navy'
                  }`
                }
              >
                {item.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <div>
        <SeitenRahmen><Outlet /></SeitenRahmen>
      </div>
    </div>
  );
}
