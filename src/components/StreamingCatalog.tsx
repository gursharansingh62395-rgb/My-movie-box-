import { useState } from 'react';
import { Bookmark, Film, Heart, Play, Search, Tv } from 'lucide-react';
import {
  filterMovies,
  formatDuration,
  type MovieFilterCriteria,
  type MovieTitle,
  type WatchlistEntry,
} from '../lib/domain';
import { HERO_BANNER_IMAGE } from '../lib/seedData';

export type CatalogSection =
  | 'home'
  | 'movies'
  | 'anime'
  | 'hindi_dubbed'
  | 'web_series'
  | 'latest'
  | 'popular'
  | 'search'
  | 'watchlist';

interface StreamingCatalogProps {
  movies: MovieTitle[];
  watchlist: Record<string, WatchlistEntry>;
  activeSection: CatalogSection;
  onSelectSection: (section: CatalogSection) => void;
  onPlayMovie: (movie: MovieTitle) => void;
  onToggleWatchlist: (movie: MovieTitle) => void;
  onToggleFavorite: (movie: MovieTitle) => void;
}

const SECTION_TABS: { id: CatalogSection; label: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'movies', label: 'Movies' },
  { id: 'anime', label: 'Anime' },
  { id: 'hindi_dubbed', label: 'Hindi Dubbed' },
  { id: 'web_series', label: 'Web Series' },
  { id: 'latest', label: 'Latest Releases' },
  { id: 'popular', label: 'Popular' },
  { id: 'search', label: 'Search' },
  { id: 'watchlist', label: 'My Watchlist' },
];

export function PosterImage({
  src,
  alt,
  title,
  className = '',
}: {
  src: string;
  alt: string;
  title: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  if (failed || !src) {
    return (
      <div
        className={`bg-gradient-to-br from-[#1d263b] via-[#131929] to-[#2b1f3a] flex flex-col items-center justify-center p-4 text-center ${className}`}
      >
        <Film className="w-8 h-8 text-[#9aa8c4] mb-2" aria-hidden="true" />
        <span className="text-xs font-medium text-[#d8e0f2] line-clamp-2">{title}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export function StreamingCatalog({
  movies,
  watchlist,
  activeSection,
  onSelectSection,
  onPlayMovie,
  onToggleWatchlist,
  onToggleFavorite,
}: StreamingCatalogProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [languageFilter, setLanguageFilter] = useState('all');
  const [genreFilter, setGenreFilter] = useState('all');

  const featuredMovie = movies.find((m) => m.isFeatured) ?? movies[0];
  const continueWatching = movies.filter((m) => {
    const entry = watchlist[m.id];
    return entry && entry.progressSeconds > 0;
  });

  const allGenres = Array.from(new Set(movies.flatMap((m) => m.genres))).sort();
  const allLanguages = Array.from(new Set(movies.flatMap((m) => m.languages))).sort();

  const criteria: MovieFilterCriteria = {
    section:
      activeSection === 'search' || activeSection === 'watchlist' ? 'home' : activeSection,
    language: languageFilter,
    genre: genreFilter,
    query: searchQuery,
  };

  let displayedMovies = filterMovies(movies, criteria);
  if (activeSection === 'watchlist') {
    displayedMovies = displayedMovies.filter((m) => Boolean(watchlist[m.id]));
  }

  return (
    <div className="space-y-8">
      {/* Sub-navigation bar for streaming sections */}
      <div
        className="flex items-center gap-2 overflow-x-auto pb-2 border-b border-[#1d273b]"
        role="tablist"
        aria-label="Catalog categories"
      >
        {SECTION_TABS.map((tab) => {
          const isActive = activeSection === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onSelectSection(tab.id)}
              className={`px-3.5 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 min-h-[40px] ${
                isActive
                  ? 'bg-[#6d5efc] text-white'
                  : 'text-[#9aa8c4] hover:text-white hover:bg-[#141c2c]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Hero Banner on Home */}
      {activeSection === 'home' && featuredMovie && (
        <section className="relative rounded-2xl overflow-hidden border border-[#1f293d] bg-[#101624]">
          <div className="relative h-[380px] md:h-[460px] w-full">
            <PosterImage
              src={featuredMovie.bannerUrl || HERO_BANNER_IMAGE}
              alt={`${featuredMovie.title} banner`}
              title={featuredMovie.title}
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#090d16] via-[#090d16]/60 to-transparent" />
            <div className="absolute inset-0 bg-gradient-to-r from-[#090d16]/90 via-[#090d16]/45 to-transparent" />

            <div className="absolute inset-x-0 bottom-0 p-6 md:p-10 max-w-2xl space-y-4">
              <div className="flex items-center gap-2 text-xs text-[#b8c4de]">
                <span>Featured Premiere</span>
                <span aria-hidden="true">·</span>
                <span>{featuredMovie.releaseYear}</span>
                <span aria-hidden="true">·</span>
                <span>{featuredMovie.languages.join(' / ')}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{formatDuration(featuredMovie.durationSeconds)}</span>
              </div>

              <h1 className="text-3xl md:text-5xl font-bold tracking-tight text-white [text-wrap:balance]">
                {featuredMovie.title}
              </h1>

              <p className="text-sm md:text-base text-[#cbd5eb] leading-relaxed line-clamp-3">
                {featuredMovie.description}
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onPlayMovie(featuredMovie)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#6d5efc] hover:bg-[#5c4deb] text-white font-semibold text-sm transition-colors whitespace-nowrap shrink-0 min-h-[44px]"
                >
                  <Play className="w-4 h-4 fill-current" aria-hidden="true" />
                  Stream Now
                </button>
                <button
                  type="button"
                  onClick={() => onToggleWatchlist(featuredMovie)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#182134]/90 hover:bg-[#222f49] border border-[#2c3a57] text-[#e6ecf9] font-medium text-sm transition-colors whitespace-nowrap shrink-0 min-h-[44px]"
                >
                  <Bookmark className="w-4 h-4" aria-hidden="true" />
                  {watchlist[featuredMovie.id] ? 'In Watchlist' : 'Add to Watchlist'}
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Continue Watching Row on Home */}
      {activeSection === 'home' && continueWatching.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold text-white">Continue Watching</h2>
            <span className="text-xs text-[#9aa8c4] tabular-nums">
              {continueWatching.length} active
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {continueWatching.map((movie) => {
              const progress = watchlist[movie.id]?.progressSeconds ?? 0;
              const pct = Math.min(100, Math.round((progress / Math.max(1, movie.durationSeconds)) * 100));
              return (
                <div
                  key={movie.id}
                  className="bg-[#111827] border border-[#1f293d] rounded-xl p-4 flex items-center gap-4"
                >
                  <PosterImage
                    src={movie.posterUrl}
                    alt={movie.title}
                    title={movie.title}
                    className="w-16 h-24 rounded-lg object-cover shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-2">
                    <h3 className="text-sm font-semibold text-white truncate">{movie.title}</h3>
                    <div className="text-xs text-[#9aa8c4] tabular-nums">
                      {formatDuration(progress)} / {formatDuration(movie.durationSeconds)}
                    </div>
                    <div className="h-1.5 bg-[#1d273b] rounded-full overflow-hidden">
                      <div className="h-full bg-[#6d5efc]" style={{ width: `${pct}%` }} />
                    </div>
                    <button
                      type="button"
                      onClick={() => onPlayMovie(movie)}
                      className="text-xs font-medium text-[#a79dff] hover:text-white transition-colors"
                    >
                      Resume Playback
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Search & Filter Controls */}
      {(activeSection === 'search' ||
        activeSection === 'movies' ||
        activeSection === 'anime' ||
        activeSection === 'hindi_dubbed' ||
        activeSection === 'web_series' ||
        activeSection === 'latest' ||
        activeSection === 'popular') && (
        <section className="bg-[#101624] border border-[#1f293d] rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="relative">
            <label htmlFor="catalog-search-input" className="sr-only">
              Search movies, anime, and web series
            </label>
            <Search
              className="w-4 h-4 text-[#8c9ab5] absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              id="catalog-search-input"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search titles, genres, or languages..."
              className="w-full pl-9 pr-3 py-2.5 bg-[#0a0f1a] border border-[#243047] rounded-lg text-sm text-white placeholder:text-[#7c8aa6] focus:outline-none focus:border-[#6d5efc]"
            />
          </div>

          <div>
            <label htmlFor="language-filter-select" className="sr-only">
              Filter by audio language
            </label>
            <select
              id="language-filter-select"
              value={languageFilter}
              onChange={(e) => setLanguageFilter(e.target.value)}
              className="w-full px-3 py-2.5 bg-[#0a0f1a] border border-[#243047] rounded-lg text-sm text-white focus:outline-none focus:border-[#6d5efc]"
            >
              <option value="all">All Audio Languages</option>
              {allLanguages.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="genre-filter-select" className="sr-only">
              Filter by genre
            </label>
            <select
              id="genre-filter-select"
              value={genreFilter}
              onChange={(e) => setGenreFilter(e.target.value)}
              className="w-full px-3 py-2.5 bg-[#0a0f1a] border border-[#243047] rounded-lg text-sm text-white focus:outline-none focus:border-[#6d5efc]"
            >
              <option value="all">All Genres</option>
              {allGenres.map((genre) => (
                <option key={genre} value={genre}>
                  {genre}
                </option>
              ))}
            </select>
          </div>
        </section>
      )}

      {/* Main Catalog Grid */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-xl font-semibold text-white">
            {SECTION_TABS.find((t) => t.id === activeSection)?.label ?? 'Catalog'}
          </h2>
          <div className="flex items-center gap-2 text-xs text-[#9aa8c4]">
            <Tv className="w-4 h-4" aria-hidden="true" />
            <span>Phone & Android TV Ready</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{displayedMovies.length} titles</span>
          </div>
        </div>

        {displayedMovies.length === 0 ? (
          <div className="bg-[#101624] border border-[#1f293d] rounded-xl p-10 text-center space-y-3">
            <p className="text-base font-medium text-white">
              {activeSection === 'watchlist'
                ? 'Your watchlist is empty'
                : 'No titles match your current filters'}
            </p>
            <p className="text-sm text-[#9aa8c4]">
              {activeSection === 'watchlist'
                ? 'Save any movie, anime, or web series to continue watching across sessions.'
                : 'Clear your search query or language filter to view the full approved catalog.'}
            </p>
            {activeSection !== 'home' && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setLanguageFilter('all');
                  setGenreFilter('all');
                  onSelectSection('home');
                }}
                className="px-4 py-2 rounded-lg bg-[#6d5efc] text-white text-sm font-medium hover:bg-[#5c4deb] transition-colors"
              >
                Browse All Releases
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {displayedMovies.map((movie) => {
              const saved = watchlist[movie.id];
              const isFav = Boolean(saved?.isFavorite);
              return (
                <article
                  key={movie.id}
                  className="bg-[#101624] border border-[#1f293d] rounded-xl overflow-hidden flex flex-col justify-between transition-transform duration-150 hover:-translate-y-0.5"
                >
                  <div>
                    <div className="relative aspect-[3/4] bg-[#0a0f1a] overflow-hidden">
                      <PosterImage
                        src={movie.posterUrl}
                        alt={`${movie.title} poster`}
                        title={movie.title}
                        className="w-full h-full object-cover scale-[1.06]"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#101624] via-transparent to-transparent" />
                    </div>

                    <div className="p-4 space-y-2">
                      <h3 className="text-base font-semibold text-white line-clamp-1">
                        {movie.title}
                      </h3>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#9aa8c4]">
                        <span>{movie.genres.slice(0, 2).join(' / ')}</span>
                        <span aria-hidden="true">·</span>
                        <span>{movie.languages.join(', ')}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{movie.releaseYear}</span>
                      </div>
                      <p className="text-xs text-[#8f9dbb] line-clamp-2 leading-relaxed">
                        {movie.description}
                      </p>
                    </div>
                  </div>

                  <div className="px-4 pb-4 pt-2 flex items-center justify-between gap-2 border-t border-[#192235]">
                    <button
                      type="button"
                      onClick={() => onPlayMovie(movie)}
                      aria-label={`Play ${movie.title}`}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#6d5efc] hover:bg-[#5c4deb] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                      Watch
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onToggleWatchlist(movie)}
                        aria-label={
                          saved
                            ? `Remove ${movie.title} from watchlist`
                            : `Add ${movie.title} to watchlist`
                        }
                        className={`min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center border transition-colors ${
                          saved
                            ? 'bg-[#1d2742] border-[#6d5efc] text-[#b4abff]'
                            : 'bg-[#131b2c] border-[#222f47] text-[#9aa8c4] hover:text-white'
                        }`}
                      >
                        <Bookmark className="w-4 h-4" aria-hidden="true" />
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleFavorite(movie)}
                        aria-label={
                          isFav
                            ? `Unfavorite ${movie.title}`
                            : `Favorite ${movie.title}`
                        }
                        className={`min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center border transition-colors ${
                          isFav
                            ? 'bg-[#2a1924] border-[#b43c5c] text-[#ff7092]'
                            : 'bg-[#131b2c] border-[#222f47] text-[#9aa8c4] hover:text-white'
                        }`}
                      >
                        <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
