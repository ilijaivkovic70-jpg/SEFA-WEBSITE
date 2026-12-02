"use client";

import { Puzzle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  type CSSProperties,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

/**
 * Tekst kao slagalica: svaka reč je jedan deo slagalice. Delovi su na
 * početku razbacani po celom ekranu sektora, a klik na „Složi tekst” (ili na
 * bilo koji deo) ih vraća na mesto, jedan za drugim, redom čitanja.
 *
 * Kako radi:
 *  - Delovi su odmah u svom pravom rasporedu (flex red koji se prelama), pa
 *    složeno stanje nije ništa drugo nego `transform: none`.
 *  - Razbacano stanje je pomeraj od tog mesta do nasumične tačke na ekranu
 *    sektora (`--dx`, `--dy`, `--rot`). Tačke se biraju iz mreže sa
 *    pomeranjem, da se delovi rasporede po celom ekranu umesto da se zbiju.
 *    Ekran je najbliži predak sa `data-puzzle-scene`.
 *  - Nasumičnost ima stalno seme (iz teksta), pa delovi posle promene
 *    veličine prozora padnu na isto mesto u mreži.
 *  - Oblik dela: desno ispupčenje (`::after`) ulazi u levo udubljenje
 *    sledećeg dela (maska na `.pz__face`), pa složeni redovi izgledaju kao
 *    spojena slagalica.
 *
 * Čitač ekrana dobija ceo tekst iz skrivenog pasusa; delovi su samo slika.
 */

/** Mali generator nasumičnih brojeva sa semenom (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

/** Položaj elementa u odnosu na pretka, u merama rasporeda (bez transform). */
function offsetIn(el: HTMLElement, root: HTMLElement) {
  let x = 0;
  let y = 0;
  for (
    let node: HTMLElement | null = el;
    node && node !== root;
    node = node.offsetParent as HTMLElement | null
  ) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y };
}

/** Koliko ekrana ostaje slobodno: zaglavlje sajta gore, mala ivica sa strane. */
const EDGE_TOP = 84;
const EDGE_SIDE = 12;
const EDGE_BOTTOM = 18;
/** Najveći nagib razbacanog dela, u stepenima. */
const MAX_TILT = 26;
/** Razmak oko zaštićenih zona (`data-puzzle-keep`), u pikselima. */
const KEEP_PAD = 14;

export function PuzzleText({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  const words = useMemo(() => text.split(/\s+/).filter(Boolean), [text]);
  const boardRef = useRef<HTMLDivElement>(null);
  const solveRef = useRef<HTMLButtonElement>(null);
  const scatterRef = useRef<HTMLButtonElement>(null);
  const [solved, setSolved] = useState(false);
  // prvo postavljanje ide bez prelaza, inače bi delovi odleteli pri učitavanju
  const [still, setStill] = useState(true);

  useLayoutEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    const scene =
      board.closest<HTMLElement>("[data-puzzle-scene]") ?? board.parentElement;
    if (!scene) return;

    const seed = hash(text);

    const place = () => {
      const pieces = Array.from(board.children) as HTMLElement[];
      const n = pieces.length;
      const W = scene.offsetWidth;
      const H = scene.offsetHeight;
      const areaW = Math.max(W - EDGE_SIDE * 2, 1);
      const areaH = Math.max(H - EDGE_TOP - EDGE_BOTTOM, 1);
      const origin = offsetIn(board, scene);

      // zone koje delovi ne smeju da prekriju (naslov sektora, dugme)
      const keep = Array.from(
        scene.querySelectorAll<HTMLElement>("[data-puzzle-keep]")
      ).map((el) => {
        const { x, y } = offsetIn(el, scene);
        return {
          l: x - KEEP_PAD,
          t: y - KEEP_PAD,
          r: x + el.offsetWidth + KEEP_PAD,
          b: y + el.offsetHeight + KEEP_PAD,
        };
      });

      // mreža približno istih proporcija kao ekran, sa rezervom ćelija za
      // one koje padnu u zaštićene zone; ćelije se izmešaju
      const slots = Math.ceil(n * 1.45);
      const cols = Math.max(1, Math.round(Math.sqrt((slots * areaW) / areaH)));
      const rows = Math.ceil(slots / cols);
      const cellW = areaW / cols;
      const cellH = areaH / rows;
      const random = rng(seed);
      const all = Array.from({ length: cols * rows }, (_, i) => i);
      for (let i = all.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [all[i], all[j]] = [all[j], all[i]];
      }
      const hits = (l: number, t: number, w: number, h: number) =>
        keep.some((k) => l < k.r && l + w > k.l && t < k.b && t + h > k.t);

      // položaj dela u ćeliji: nasumično unutar nje, ali uvek na ekranu
      const spot = (cell: number, pw: number, ph: number, jx: number, jy: number) => ({
        x: Math.min(
          Math.max(EDGE_SIDE + (cell % cols) * cellW + (cellW - pw) * jx, EDGE_SIDE),
          W - EDGE_SIDE - pw
        ),
        y: Math.min(
          Math.max(EDGE_TOP + Math.floor(cell / cols) * cellH + (cellH - ph) * jy, EDGE_TOP),
          H - EDGE_BOTTOM - ph
        ),
      });

      const free = [...all];

      pieces.forEach((piece) => {
        const pw = piece.offsetWidth;
        const ph = piece.offsetHeight;
        const jx = random();
        const jy = random();
        const tilt = (random() * 2 - 1) * MAX_TILT;

        // prva slobodna ćelija u kojoj deo ne prekriva naslov ni dugme;
        // ako takve nema, uzima se prva preostala
        let pick = free.findIndex((cell) => {
          const p = spot(cell, pw, ph, jx, jy);
          return !hits(p.x, p.y, pw, ph);
        });
        if (pick < 0) pick = 0;
        const [cell] = free.splice(pick, 1);
        const { x: tx, y: ty } = spot(cell ?? 0, pw, ph, jx, jy);

        piece.style.setProperty(
          "--dx",
          `${(tx - origin.x - piece.offsetLeft).toFixed(1)}px`
        );
        piece.style.setProperty(
          "--dy",
          `${(ty - origin.y - piece.offsetTop).toFixed(1)}px`
        );
        piece.style.setProperty("--rot", `${tilt.toFixed(1)}deg`);
      });
    };

    place();
    const observer = new ResizeObserver(place);
    observer.observe(scene);
    observer.observe(board);

    // prelazi se uključuju tek kad je razbacano stanje već nacrtano
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setStill(false));
    });

    return () => {
      observer.disconnect();
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, [text]);

  // fokus prelazi na drugo dugme samo kad je pritisnuto tastaturom
  // (`detail === 0`), da se posle klika mišem ne pojavi okvir fokusa
  const solve = (e: React.MouseEvent) => {
    if (solved) return;
    setSolved(true);
    if (e.detail === 0) {
      requestAnimationFrame(() =>
        scatterRef.current?.focus({ preventScroll: true })
      );
    }
  };
  const scatter = (e: React.MouseEvent) => {
    setSolved(false);
    if (e.detail === 0) {
      requestAnimationFrame(() =>
        solveRef.current?.focus({ preventScroll: true })
      );
    }
  };

  const n = words.length;

  return (
    <div
      className={`pz ${className ?? ""}`}
      data-state={solved ? "solved" : "scattered"}
      data-still={still || undefined}
    >
      <p className="sr-only">{text}</p>

      <div
        ref={boardRef}
        className="pz__board"
        aria-hidden="true"
        onClick={solved ? undefined : solve}
      >
        {words.map((word, i) => {
          // složi se redom čitanja, uz malo slučajnosti da ne bude mehanički
          const wobble = ((i * 37) % 11) / 11;
          return (
            <span
              key={i}
              className="pz__piece"
              style={
                {
                  "--in": `${((i / n) * 0.75 + wobble * 0.12).toFixed(3)}s`,
                  "--out": `${(wobble * 0.18).toFixed(3)}s`,
                } as CSSProperties
              }
            >
              <span className="pz__face">{word}</span>
            </span>
          );
        })}
      </div>

      {/* isto uglačano mint dugme kao na stranici „Postani član”; omotač ga
          drži u sredini table, jer samo dugme koristi transform za hover */}
      <div className="pz__solve" data-puzzle-keep>
        <Button
          ref={solveRef}
          size="lg"
          onClick={solve}
          tabIndex={solved ? -1 : 0}
          aria-hidden={solved || undefined}
        >
          <Puzzle aria-hidden="true" />
          Složi tekst
        </Button>
      </div>

      <button
        ref={scatterRef}
        type="button"
        className="pz__scatter"
        onClick={scatter}
        tabIndex={solved ? 0 : -1}
        aria-hidden={!solved || undefined}
      >
        <RotateCcw className="size-3.5" aria-hidden="true" />
        Razbaci ponovo
      </button>
    </div>
  );
}
