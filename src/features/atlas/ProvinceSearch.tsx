import { useId, useState } from 'react';
import { searchProvinces } from '../../data/provinces';
import { PILOT_PROVINCE_CODE } from '../../data/provinces';

export function ProvinceSearch({ onPick }: { onPick(code: number): void }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const results = searchProvinces(q, 7);
  const open = results.length > 0;

  const pick = (code: number) => {
    setQ('');
    onPick(code);
  };

  return (
    <div className="search">
      <label className="visually-hidden" htmlFor={`${listId}-input`}>
        İl ara
      </label>
      <input
        id={`${listId}-input`}
        className="search__input"
        placeholder="İl ara — ad veya plaka"
        value={q}
        autoComplete="off"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => (a + 1) % results.length);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => (a - 1 + results.length) % results.length);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(results[active].code);
          } else if (e.key === 'Escape') {
            setQ('');
          }
        }}
      />
      <span className="search__kbd mono" aria-hidden>
        /
      </span>
      {open && (
        <ul className="search__list" id={listId} role="listbox">
          {results.map((p, i) => (
            <li
              key={p.code}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'is-active' : ''}
              onPointerDown={(e) => {
                e.preventDefault();
                pick(p.code);
              }}
            >
              <span className="mono">{String(p.code).padStart(2, '0')}</span>
              {p.name}
              {p.code === PILOT_PROVINCE_CODE && <span className="search__pilot mono">pilot</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
