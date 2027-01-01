import { ExternalLink, Loader2 } from "lucide-react";
import { COUNTRIES, countryName, webSearchUrl, type WatchOptions } from "@watchmarks/shared/watch";

interface WhereToWatchProps {
  title: string;
  /** False while the item's title is not known. */
  isKnown: boolean;
  data: WatchOptions | null;
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  country: string;
  onCountryChange: (code: string) => void;
}

/** The services that have a title, for the chosen country. */
export function WhereToWatch({ title, isKnown, data, isLoading, isError, onRetry, country, onCountryChange }: WhereToWatchProps) {
  const own = countryName(country);
  const link = "inline-flex min-h-9 items-center gap-1 text-sm text-white/70 underline-offset-4 hover:text-white hover:underline";
  return (
    <div className="space-y-3">
      <label className="flex items-center justify-between gap-3 text-sm text-white/60">
        Country
        <select value={country} onChange={(event) => onCountryChange(event.target.value)} className="min-h-10 min-w-0 max-w-[65%] rounded-md border border-white/10 bg-[#19191c] px-2 text-sm text-white outline-none focus-visible:ring-2 focus-visible:ring-primary">
          {COUNTRIES.map((item) => <option key={item.code} value={item.code}>{item.name}</option>)}
        </select>
      </label>
      {!isKnown ? (
        <p className="text-sm text-white/60">Choose the right title first. Then the services that have it show up here.</p>
      ) : isLoading ? (
        <Loader2 className="h-5 w-5 animate-spin text-white/50" aria-label="Looking for streaming services" />
      ) : isError || !data ? (
        <p role="alert" className="text-sm text-white/60">Couldn't load the services. <button type="button" onClick={onRetry} className="underline hover:text-white">Try again</button></p>
      ) : data.options.length === 0 ? (
        <p className="text-sm text-white/60">No service is listed for this title yet.</p>
      ) : (
        <>
          {!data.isOwnCountry && <p className="text-sm text-amber-200">Nothing is listed for {own}. These are for {countryName(data.country)}.</p>}
          <ul className="space-y-2">
            {data.options.map((option) => (
              <li key={option.id}>
                <a href={option.url} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-3 rounded-md bg-white/[0.05] px-3 py-2 outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-primary">
                  {option.logoUrl && <img src={option.logoUrl} alt="" className="h-7 w-7 shrink-0 rounded-md" />}
                  <span className="min-w-0 flex-1 truncate text-sm text-white">{option.name}</span>
                  <span className="shrink-0 text-xs text-white/60">{option.note}</span>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-white/50" aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
          <p className="text-xs text-white/45">Services from JustWatch.</p>
        </>
      )}
      <a href={webSearchUrl(title)} target="_blank" rel="noopener noreferrer" className={link}>Search the web instead</a>
    </div>
  );
}
