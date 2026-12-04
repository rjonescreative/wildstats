// Schedule view module
import { getSchedule, getStandings } from '../api.js';
import { getUIState, setUIState } from '../state.js';
import { PLAYOFF_MODE, getPastSeasons, getSeasonLabel, seasonFromLabel } from '../seasonConfig.js';
import { navigateTo } from '../router.js';
import { NHL_TEAMS } from '../teams.js';

// Current teams use the site's logo files. Former teams (Phoenix/Arizona Coyotes, Atlanta
// Thrashers) have no local file, so use the era-correct logo from the NHL schedule data.
const LOCAL_LOGO_TEAMS = new Set(NHL_TEAMS.map(t => t.abbrev));

function opponentLogo(team) {
    if (LOCAL_LOGO_TEAMS.has(team.abbrev)) return `/logos/${team.abbrev}_dark.svg`;
    return team.darkLogo || team.logo || `/logos/${team.abbrev}_dark.svg`;
}

let allGames = [];
let playoffGames = [];
let playoffTeams = new Set();
let pastMode = false; // viewing a completed season (no "Hide Past Games" toggle)

// Highlight the Current Season / Past Seasons sub-nav
function updateSubNav(subView) {
    document.querySelectorAll('.schedule-controls .view-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === subView);
    });
}

export async function init(subView = 'current') {
    updateSubNav(subView);
    pastMode = subView === 'past';
    if (pastMode) return initPastSeason();

    try {
        const [scheduleData, standingsResult] = await Promise.all([
            getSchedule(),
            getStandings().catch(() => null)
        ]);

        // Filter to regular season games only (gameType === 2)
        allGames = scheduleData.games.filter(g => g.gameType === 2);

        // Store playoff games separately (gameType === 3)
        playoffGames = scheduleData.games.filter(g => g.gameType === 3);

        // Build set of teams currently in playoff position (top 8 in each conference)
        playoffTeams = new Set();
        if (PLAYOFF_MODE && standingsResult?.standings) {
            standingsResult.standings.forEach(team => {
                if (team.conferenceSequence <= 8) {
                    playoffTeams.add(team.teamAbbrev.default);
                }
            });
        }

        // Render the schedule
        renderToggle();
        renderTables();

        // Set up toggle event listener
        setupToggle();

    } catch (error) {
        console.error('Error loading schedule:', error);
        document.getElementById('schedule-container').innerHTML =
            '<div class="loading">Error loading schedule.</div>';
    }
}

// Past Seasons: dropdown of every completed season (default: last season) and that
// season's full schedule, plus playoff games if the Wild made the playoffs
async function initPastSeason() {
    const container = document.getElementById('schedule-container');
    const seasons = getPastSeasons();
    const urlLabel = (window.location.pathname.match(/^\/schedule\/past\/(\d{4}-\d{2})$/) || [])[1];
    const fromUrl = urlLabel && seasonFromLabel(urlLabel);
    const season = seasons.includes(fromUrl) ? fromUrl : seasons[0];

    container.innerHTML = `
        <div class="schedule-season-picker">
            <label for="schedule-season-select" class="schedule-season-label">Season</label>
            <select id="schedule-season-select" class="schedule-season-select">
                ${seasons.map(s => `<option value="${getSeasonLabel(s)}"${s === season ? ' selected' : ''}>${getSeasonLabel(s)}</option>`).join('')}
            </select>
        </div>
        <div id="schedule-tables"><div class="loading">Loading schedule...</div></div>
    `;
    document.getElementById('schedule-season-select').addEventListener('change', e => {
        navigateTo(`/schedule/past/${e.target.value}`);
    });

    try {
        const scheduleData = await getSchedule(season);
        // Ignore a slow response if the user has since picked another season
        if (!window.location.pathname.startsWith('/schedule/past') ||
            document.getElementById('schedule-season-select')?.value !== getSeasonLabel(season)) return;

        allGames = (scheduleData.games ?? []).filter(g => g.gameType === 2);
        playoffGames = (scheduleData.games ?? []).filter(g => g.gameType === 3);
        playoffTeams = new Set();
        renderTables();
    } catch (error) {
        console.error('Error loading past schedule:', error);
        document.getElementById('schedule-tables').innerHTML = '<div class="loading">Error loading schedule.</div>';
    }
}

export function render() {
    // Only re-render the tables, not the toggle
    renderTables();
}

function hasUpcomingRegularSeasonGames() {
    return allGames.some(g =>
        g.gameState === 'FUT' || g.gameState === 'PRE' ||
        g.gameState === 'LIVE' || g.gameState === 'CRIT'
    );
}

function hasUpcomingPlayoffGames() {
    return playoffGames.some(g =>
        g.gameState === 'FUT' || g.gameState === 'PRE' ||
        g.gameState === 'LIVE' || g.gameState === 'CRIT'
    );
}

function renderToggle() {
    const container = document.getElementById('schedule-container');
    const uiState = getUIState('schedule');
    const isChecked = uiState.hidePastGames ? 'checked' : '';
    const showToggle = hasUpcomingRegularSeasonGames() || hasUpcomingPlayoffGames();

    const toggleHtml = `
        ${showToggle ? `
        <div class="schedule-header">
            <label class="schedule-toggle">
                <span class="toggle-label">Hide Past Games</span>
                <input type="checkbox" id="hide-past-games-toggle" ${isChecked}>
                <span class="toggle-slider"></span>
            </label>
        </div>` : ''}
        <div id="schedule-tables"></div>
    `;
    container.innerHTML = toggleHtml;
}

function renderTables() {
    const uiState = getUIState('schedule');
    const hidePastGames = !pastMode && (uiState.hidePastGames || false);

    // Filter games based on toggle
    let gamesToShow = allGames;
    if (hidePastGames) {
        gamesToShow = allGames.filter(g => g.gameState === 'FUT' || g.gameState === 'LIVE' || g.gameState === 'CRIT');
    }

    // Group games by month
    const gamesByMonth = groupGamesByMonth(gamesToShow);

    // Render all month tables (without toggle)
    const tablesContainer = document.getElementById('schedule-tables');
    if (tablesContainer) {
        tablesContainer.innerHTML = Object.entries(gamesByMonth)
            .map(([month, games]) => createMonthTable(month, games))
            .join('') + renderPlayoffKey() + renderPlayoffSection(hidePastGames);
    }
}

function renderPlayoffSection(hidePastGames) {
    if (playoffGames.length === 0) return '';

    let gamesToShow = playoffGames;
    if (hidePastGames) {
        gamesToShow = playoffGames.filter(g => g.gameState === 'FUT' || g.gameState === 'LIVE' || g.gameState === 'CRIT');
    }

    if (gamesToShow.length === 0) return '';

    return `
        <div class="standings-section schedule-month schedule-playoffs">
            <h2 class="section-title"><img src="/images/stanley-cup.png" alt="" class="stanley-cup-icon">Stanley Cup Playoffs</h2>
            <div class="standings-table schedule-table">
                <table>
                    <thead>
                        <tr>
                            <th>Date</th>
                            <th></th>
                            <th>Matchup</th>
                            <th class="hide-mobile">TV</th>
                            <th class="hide-mobile center">Links</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${gamesToShow.map(game => createGameRow(game, true)).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;
}

function renderPlayoffKey() {
    if (!PLAYOFF_MODE || !hasUpcomingRegularSeasonGames()) return '';
    return `
        <div class="schedule-playoff-key">
            <span class="key-item"><span class="opp-in-playoffs">OPP</span> In playoff position</span>
            <span class="key-item"><span class="opp-out-playoffs">OPP</span> Outside playoff position</span>
        </div>
    `;
}

function setupToggle() {
    const toggle = document.getElementById('hide-past-games-toggle');
    if (toggle) {
        toggle.addEventListener('change', (e) => {
            setUIState('schedule', { hidePastGames: e.target.checked });
            renderTables();
        });
    }
}

export function cleanup() {
    const toggle = document.getElementById('hide-past-games-toggle');
    if (toggle) {
        toggle.removeEventListener('change', setupToggle);
    }
}

// Group games by month
function groupGamesByMonth(games) {
    const months = {};

    games.forEach(game => {
        const date = new Date(game.gameDate + 'T00:00:00');
        const monthKey = date.toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'long'
        });
        if (!months[monthKey]) {
            months[monthKey] = [];
        }
        months[monthKey].push(game);
    });

    return months;
}

// Format game time in Central timezone
function formatGameTime(startTimeUTC) {
    const date = new Date(startTimeUTC);
    return new Intl.DateTimeFormat('en-US', {
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZoneName: 'short'
    }).format(date);
}

// Format game date
function formatGameDate(dateString) {
    const date = new Date(dateString + 'T00:00:00');
    return date.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric'
    });
}

// Get W/L result with OT/SO notation
function getGameResult(game) {
    const isMinHome = game.homeTeam.abbrev === 'MIN';
    const minScore = isMinHome ? game.homeTeam.score : game.awayTeam.score;
    const oppScore = isMinHome ? game.awayTeam.score : game.homeTeam.score;

    if (minScore === undefined) return '--';

    const didWin = minScore > oppScore;
    const periodType = game.periodDescriptor?.periodType || 'REG';

    if (didWin) {
        return periodType === 'OT' ? 'W (OT)' :
               periodType === 'SO' ? 'W (SO)' : 'W';
    } else {
        return periodType === 'OT' ? 'L (OT)' :
               periodType === 'SO' ? 'L (SO)' : 'L';
    }
}

// ESPN+ has carried out-of-market games that aren't on a national US broadcast since 2021-22
const ESPN_PLUS_FIRST_SEASON = 20212022;

// The Wild's TV providers: in-market is the Wild's own US feed (H/A market); out-of-market is the
// US national feed (market N) or, failing that, ESPN+. A national-only game has no in-market entry.
export function getTVProviders(game) {
    const broadcasts = game.tvBroadcasts || [];
    if (!broadcasts.length) return { inMarket: null, outOfMarket: null };

    const market = game.homeTeam.abbrev === 'MIN' ? 'H' : 'A';
    const us = broadcasts.filter(b => b.countryCode === 'US');
    const local = us.find(b => b.market === market);
    const national = us.find(b => b.market === 'N');

    if (!local) {
        // National exclusive (TNT, ESPN...) or no US listing at all
        const only = national || us[0] || broadcasts[0];
        return { inMarket: null, outOfMarket: null, national: only.network.trim() };
    }

    const espnPlus = !game.season || game.season >= ESPN_PLUS_FIRST_SEASON ? 'ESPN+' : null;
    return {
        inMarket: local.network.trim(),
        outOfMarket: national ? national.network.trim() : espnPlus
    };
}

// Plain-text TV label (the in-market provider, or the national one)
export function getTVBroadcast(game) {
    const { inMarket, national } = getTVProviders(game);
    return inMarket || national || '--';
}

// TV label: the in-market provider and the out-of-market one side by side ("Wild+/ESPN+")
export function renderTVProviders(game) {
    const { inMarket, outOfMarket, national } = getTVProviders(game);
    if (national) return `<span class="tv-providers" title="National broadcast">${national}</span>`;
    if (!inMarket) return '--';
    if (!outOfMarket) return `<span class="tv-providers">${inMarket}</span>`;
    return `<span class="tv-providers" title="In market: ${inMarket} · Out of market: ${outOfMarket}">${inMarket}/${outOfMarket}</span>`;
}

// Create month table HTML
function createMonthTable(monthName, games) {
    return `
        <div class="standings-section schedule-month">
            <h2 class="section-title">${monthName}</h2>
            <div class="standings-table schedule-table">
                <table>
                    <thead>
                        <tr>
                            <th>Date</th>
                            <th></th>
                            <th>Matchup</th>
                            <th class="hide-mobile">TV</th>
                            <th class="hide-mobile center">Links</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${games.map(game => createGameRow(game)).join('')}
                    </tbody>
                </table>
            </div>
        </div>
    `;
}

// Create game row HTML
function createGameRow(game, isPlayoff = false) {
    const isMinHome = game.homeTeam.abbrev === 'MIN';
    const oppTeam = isMinHome ? game.awayTeam : game.homeTeam;
    const isFuture = game.gameState === 'FUT' || game.gameState === 'LIVE' || game.gameState === 'CRIT';
    const isPast = game.gameState === 'FINAL' || game.gameState === 'OFF';

    const date = formatGameDate(game.gameDate);
    const dayOfWeek = new Date(game.gameDate + 'T00:00:00')
        .toLocaleDateString('en-US', { weekday: 'short' });
    const dateDisplay = date;
    const timeDisplay = isFuture ? `${dayOfWeek}, ${formatGameTime(game.startTimeUTC)}` : '';

    // Scores
    const minScore = isMinHome ? game.homeTeam.score : game.awayTeam.score;
    const oppScore = isMinHome ? game.awayTeam.score : game.homeTeam.score;

    // Result
    const result = isPast ? getGameResult(game) : '';
    const resultClass = result.startsWith('W') ? 'game-win' :
                       result.startsWith('L') ? 'game-loss' : '';

    // TV
    const tvNetwork = renderTVProviders(game);

    // Matchup with grid structure for alignment
    const oppLogo = opponentLogo(oppTeam);
    let matchup;
    if (isPast) {
        matchup = isMinHome
            ? `<span class="matchup-away-logo"><img src="${oppLogo}" alt="${oppTeam.abbrev}" class="team-logo"></span><span class="matchup-away-team">${oppTeam.abbrev}</span><span class="matchup-away-score">${oppScore}</span><span class="matchup-at">@</span><span class="matchup-home-score">${minScore}</span><span class="matchup-home-team">MIN</span><span class="matchup-home-logo"><img src="/logos/MIN_dark.svg" alt="MIN" class="team-logo"></span><span class="matchup-result ${resultClass}">${result}</span>`
            : `<span class="matchup-away-logo"><img src="/logos/MIN_dark.svg" alt="MIN" class="team-logo"></span><span class="matchup-away-team">MIN</span><span class="matchup-away-score">${minScore}</span><span class="matchup-at">@</span><span class="matchup-home-score">${oppScore}</span><span class="matchup-home-team">${oppTeam.abbrev}</span><span class="matchup-home-logo"><img src="${oppLogo}" alt="${oppTeam.abbrev}" class="team-logo"></span><span class="matchup-result ${resultClass}">${result}</span>`;
    } else {
        const oppPlayoffClass = (isPlayoff || !PLAYOFF_MODE) ? '' : (playoffTeams.has(oppTeam.abbrev) ? 'opp-in-playoffs' : 'opp-out-playoffs');
        matchup = isMinHome
            ? `<span class="matchup-away-logo"><img src="${oppLogo}" alt="${oppTeam.abbrev}" class="team-logo"></span><span class="matchup-away-team ${oppPlayoffClass}">${oppTeam.abbrev}</span><span class="matchup-at">@</span><span class="matchup-home-team">MIN</span><span class="matchup-home-logo"><img src="/logos/MIN_dark.svg" alt="MIN" class="team-logo"></span><span class="matchup-tv-mobile">${tvNetwork}</span>`
            : `<span class="matchup-away-logo"><img src="/logos/MIN_dark.svg" alt="MIN" class="team-logo"></span><span class="matchup-away-team">MIN</span><span class="matchup-at">@</span><span class="matchup-home-team ${oppPlayoffClass}">${oppTeam.abbrev}</span><span class="matchup-home-logo"><img src="${oppLogo}" alt="${oppTeam.abbrev}" class="team-logo"></span><span class="matchup-tv-mobile">${tvNetwork}</span>`;
    }

    // Links
    let links = '';
    const isLive = game.gameState === 'LIVE';
    if (isLive && game.gameCenterLink) {
        links = `<a href="https://www.nhl.com${game.gameCenterLink}" target="_blank" rel="noopener" class="game-link live-link">Live ↗</a>`;
    } else if (isPast && game.gameCenterLink) {
        links = `<a href="https://www.nhl.com${game.gameCenterLink}" target="_blank" rel="noopener" class="game-link">Recap ↗</a>`;
    } else if (isFuture && game.ticketsLink) {
        links = `<a href="${game.ticketsLink}" target="_blank" rel="noopener" class="game-link">Tickets ↗</a>`;
    }

    const homeAwayClass = isMinHome ? 'game-home' : 'game-away';

    const gameStateClass = isPast ? 'past-game' : 'future-game';

    return `
        <tr class="${resultClass} ${homeAwayClass}">
            <td>${dateDisplay}</td>
            <td>${timeDisplay}</td>
            <td class="matchup-cell ${gameStateClass}">${matchup}</td>
            <td class="hide-mobile">${tvNetwork}</td>
            <td class="hide-mobile center">${links}</td>
        </tr>
    `;
}
