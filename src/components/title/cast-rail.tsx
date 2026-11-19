import { posterUrl } from "@/lib/poster";
import { ScrollRail } from "@/components/ui/scroll-rail";
import type { CastMember } from "@/server/metadata";

/**
 * The top-billed cast, as faces.
 *
 * A rail because a cast is scanned rather than read: the old "With …" sentence
 * made the reader parse six names to find one face. It follows the house rail
 * pattern from the browse page — a focusable scroller, native scroll-snap, the
 * next card visible edge-on — so no client JavaScript is involved and the page's
 * URL stays the only state.
 *
 * The box is 4:5 rather than the poster's 2:3: a headshot cropped to a poster
 * shape loses the shoulders that make a face read as a person, and the shorter
 * card keeps six of them from becoming a second wall.
 *
 * A person with no `profile_path` keeps the same box with their initials. That
 * is the honest placeholder: TMDB has no photo, and a generic silhouette would
 * say the person is missing rather than the image.
 */
export function CastRail({ cast }: { cast: CastMember[] }) {
  if (cast.length === 0) return null;

  return (
    <section data-cast-section="" className="mt-12 sm:mt-14">
      <h2 id="rail-cast" className="text-lg font-semibold tracking-[-0.01em] text-foreground sm:text-xl">
        Cast
      </h2>

      <ScrollRail railId="cast" label="Cast" labelledBy="rail-cast" className="mt-4 sm:mt-5">
        {/*
          The width lives on the list, not the card, as it does on a poster rail:
          `w-max` is what lets the row overflow its scroller instead of shrinking
          every card. Six at 9.5rem are 1012px against the 852px the page has at
          900, so the region still scrolls and the arrows still earn their place;
          at the page's 976px max width the sixth card still peeks.
        */}
        <ul
          role="list"
          className="flex w-max gap-4 py-1 [&>li]:w-[7rem] [&>li]:snap-start sm:gap-5 sm:[&>li]:w-[9.5rem]"
        >
          {cast.map((member, index) => (
            <CastCard key={`${member.name}-${index}`} member={member} />
          ))}
        </ul>
      </ScrollRail>
    </section>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.charAt(0) ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1]?.charAt(0) ?? "" : "";
  return `${first}${last}`.toUpperCase();
}

function CastCard({ member }: { member: CastMember }) {
  const photo = posterUrl(member.profilePath, "w185");
  const retina = posterUrl(member.profilePath, "h632");

  return (
    <li className="flex min-w-0 flex-col" data-cast-card="">
      <div className="relative aspect-[4/5] w-full shrink-0 overflow-hidden rounded-[var(--radius)] border border-border bg-elevated">
        {photo ? (
          // The caption below already names the person and the character, so
          // the image is decorative: a second copy in alt text is noise.
          <img
            src={photo}
            srcSet={retina ? `${photo} 1x, ${retina} 2x` : undefined}
            alt=""
            loading="lazy"
            decoding="async"
            data-cast-photo=""
            className="h-full w-full object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="absolute inset-0 flex items-center justify-center text-2xl font-semibold tracking-tight text-muted/50"
          >
            {initials(member.name)}
          </span>
        )}
      </div>

      {/* Two lines reserved on the name, one on the character: the name is the
          identity and must not truncate, while the role is secondary and a
          single reserved line keeps the rail a little shorter than the poster
          rail above it. */}
      <h3 className="mt-2 line-clamp-2 min-h-[2lh] text-sm font-medium leading-snug text-foreground">
        {member.name}
      </h3>
      <p className="mt-auto line-clamp-1 min-h-[1lh] pt-0.5 text-xs leading-snug text-muted">
        {member.character}
      </p>
    </li>
  );
}