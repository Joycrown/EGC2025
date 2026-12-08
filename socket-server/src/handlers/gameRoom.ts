import { Server, Socket } from 'socket.io';
import { randomUUID } from 'crypto';
import { prisma } from '../db/prisma';
import { AuthUser } from '../types';
import {
  activeSessions,
  getCurrentState,
  handleHangmanGuess,
  registerParticipantSocket,
  startGame,
  startHangmanSecondHalf,
  unregisterParticipantSocket,
} from '../engine/turnManager';
import {
  activeScrambleSessions,
  getCurrentScrambleState,
  handleScrambleGuess,
  registerScrambleParticipantSocket,
  startScrambleGame,
  startScrambleSecondHalf,
  unregisterScrambleParticipantSocket,
} from '../engine/scrambleManager';
import {
  activeChainSessions,
  getCurrentChainState,
  handleChainGuess,
  registerChainParticipantSocket,
  startChainGame,
  startChainSecondHalf,
  unregisterChainParticipantSocket,
} from '../engine/chainManager';
import {
  activeCategorySessions,
  getCategoriesState,
  handleCategoriesGuess,
  startCategoriesGame,
  startCategoriesSecondHalf,
} from '../engine/categoriesManager';
import {
  activeTrivaSessions,
  getTriviaState,
  handleTriviaBuzz,
  handleTriviaAnswer,
  startTriviaGame,
  startTriviaSecondHalf,
} from '../engine/triviaManager';
import { isAdmin } from '../middleware/auth';
import { StartOptions } from '../types';

// Tracks which participant userIds have confirmed their mic per session.
// In-memory only — resets on server restart, which is fine (players re-join).
const micReadyMap = new Map<string, Set<string>>();

// ─── Practice round → countdown → main game ──────────────────────────────────
// Pressing Start runs a short practice round first (once per game), then a
// countdown, then the real game. In-memory only, like the game sessions.
const PRACTICE_REVEAL_MS = 3000;     // let everyone see the last practice answer
const MAIN_COUNTDOWN_SECONDS = 10;   // "Main game starts in…" countdown

interface StartFlow {
  phase: 'practice' | 'countdown';
  countdownShown: boolean;
  startsAt: number; // when the main game starts (countdown phase only)
}
const startFlows = new Map<string, StartFlow>();
const practiceDone = new Set<string>();

// Start the right engine for this game type, then hook up everyone already in
// the room and set their mics (same steps for practice and the real game).
async function startEngine(io: Server, sessionId: string, gameType: string | undefined, opts: StartOptions = {}): Promise<void> {
  if (gameType === 'WORD_SCRAMBLE') {
    await startScrambleGame(io, sessionId, opts);
  } else if (gameType === 'WORD_CHAIN') {
    await startChainGame(io, sessionId, opts);
  } else if (gameType === 'BIBLE_CATEGORIES') {
    await startCategoriesGame(io, sessionId, opts);
  } else if (gameType === 'BIBLE_TRIVIA') {
    await startTriviaGame(io, sessionId, opts);
  } else {
    await startGame(io, sessionId, opts);
  }

  // Register all online participants into the active session
  const hangmanSession = activeSessions.get(sessionId);
  const scrambleSession = activeScrambleSessions.get(sessionId);
  const chainSession = activeChainSessions.get(sessionId);
  const activeSession = hangmanSession ?? scrambleSession ?? chainSession;

  if (activeSession) {
    const socketsInRoom = await io.in(sessionId).fetchSockets();
    for (const s of socketsInRoom) {
      const su = s.data.user as AuthUser;
      if (activeSession.participantTeams.has(su.id)) {
        if (hangmanSession) registerParticipantSocket(hangmanSession, su.id, s.id);
        else if (scrambleSession) registerScrambleParticipantSocket(scrambleSession, su.id, s.id);
        else if (chainSession) registerChainParticipantSocket(chainSession, su.id, s.id);
      }
    }

    if (hangmanSession) {
      for (const [uid, sid] of Array.from(hangmanSession.participantSockets.entries())) {
        const tid = hangmanSession.participantTeams.get(uid);
        io.to(sid).emit('mic:control', { enabled: tid === hangmanSession.currentTurnTeamId });
      }
    } else if (scrambleSession) {
      for (const [uid, sid] of Array.from(scrambleSession.participantSockets.entries())) {
        const tid = scrambleSession.participantTeams.get(uid);
        io.to(sid).emit('mic:control', { enabled: tid === scrambleSession.currentTurnTeamId });
      }
    } else if (chainSession) {
      for (const [uid, sid] of Array.from(chainSession.participantSockets.entries())) {
        const tid = chainSession.participantTeams.get(uid);
        io.to(sid).emit('mic:control', { enabled: tid === chainSession.currentTurnTeamId });
      }
    }
  }
}

// Practice finished: short pause, then a countdown, then the real game (scores from 0–0).
function scheduleMainGame(io: Server, sessionId: string, gameType: string | undefined): void {
  const flow: StartFlow = {
    phase: 'countdown',
    countdownShown: false,
    startsAt: Date.now() + PRACTICE_REVEAL_MS + MAIN_COUNTDOWN_SECONDS * 1000,
  };
  startFlows.set(sessionId, flow);

  setTimeout(() => {
    flow.countdownShown = true;
    io.to(sessionId).emit('practice:ended', { startsIn: MAIN_COUNTDOWN_SECONDS });

    setTimeout(async () => {
      startFlows.delete(sessionId);
      try {
        await startEngine(io, sessionId, gameType);
      } catch (err) {
        console.error('main game start after practice failed', err);
        const message = err instanceof Error ? err.message : 'Failed to start game';
        io.to(sessionId).emit('game:start-failed', { message });
      }
    }, MAIN_COUNTDOWN_SECONDS * 1000);
  }, PRACTICE_REVEAL_MS);
}

interface RosterEntry {
  userId: string;
  fullName: string;
  teamId: string;
  teamName: string;
}

async function getRoster(sessionId: string): Promise<RosterEntry[]> {
  const entries = await prisma.gameRoster.findMany({
    where: { gameSessionId: sessionId },
    include: { user: { select: { id: true, fullName: true } }, team: { select: { name: true } } },
  });
  return entries.map(e => ({
    userId: e.userId,
    fullName: e.user.fullName,
    teamId: e.teamId,
    teamName: e.team.name,
  }));
}

function getActiveSession(sessionId: string) {
  return activeSessions.get(sessionId)
    ?? activeScrambleSessions.get(sessionId)
    ?? activeChainSessions.get(sessionId)
    ?? activeCategorySessions.get(sessionId)
    ?? activeTrivaSessions.get(sessionId)
    ?? null;
}

async function getSpectatorCount(io: Server, sessionId: string): Promise<number> {
  const sockets = await io.in(sessionId).fetchSockets();
  const active = getActiveSession(sessionId);
  const participantIds = active && 'participantSockets' in active
    ? new Set((active as { participantSockets: Map<string, string> }).participantSockets.keys())
    : new Set<string>();
  return sockets.filter(s => !participantIds.has((s.data.user as AuthUser).id)).length;
}

export function registerGameRoomHandlers(io: Server, socket: Socket): void {
  const user = socket.data.user as AuthUser;

  socket.on('join-room', async (sessionId: string) => {
    try {
      const dbSession = await prisma.gameSession.findUnique({
        where: { id: sessionId },
        include: { teamA: true, teamB: true },
      });

      if (!dbSession) {
        socket.emit('error', { message: 'Game session not found' });
        return;
      }

      const rosterEntry = await prisma.gameRoster.findUnique({
        where: { gameSessionId_userId: { gameSessionId: sessionId, userId: user.id } },
        include: { team: true },
      });

      const isParticipant = !!rosterEntry;
      const role = isParticipant ? 'participant' : 'spectator';
      const teamId = rosterEntry?.teamId ?? null;
      const teamName = rosterEntry?.team?.name ?? null;

      socket.join(sessionId);
      socket.data.sessionId = sessionId;
      socket.data.role = role;

      const hangmanSession = activeSessions.get(sessionId);
      const scrambleSession = activeScrambleSessions.get(sessionId);
      const chainSession = activeChainSessions.get(sessionId);
      const categoriesSession = activeCategorySessions.get(sessionId);
      const trivSession = activeTrivaSessions.get(sessionId);

      if (isParticipant) {
        if (hangmanSession) registerParticipantSocket(hangmanSession, user.id, socket.id);
        if (scrambleSession) registerScrambleParticipantSocket(scrambleSession, user.id, socket.id);
        if (chainSession) registerChainParticipantSocket(chainSession, user.id, socket.id);
      }

      socket.emit('room:joined', { role, teamId, teamName });

      // Someone (re)joining — e.g. after a refresh — needs the current mic readiness too
      const readyUserIds = micReadyMap.get(sessionId);
      if (readyUserIds?.size) {
        socket.emit('room:mic-status', { readyUserIds: Array.from(readyUserIds) });
      }

      // Send current game state
      const catState = getCategoriesState(sessionId);
      const trivState = getTriviaState(sessionId);
      const state = getCurrentState(sessionId) ?? getCurrentScrambleState(sessionId) ?? getCurrentChainState(sessionId)
        ?? (catState ? { categories: catState, currentTurnTeamId: catState.currentTurnTeamId, timeLeft: catState.timeLeft } : null)
        ?? (trivState ? { trivia: trivState, currentTurnTeamId: trivState.currentTurnTeamId, timeLeft: trivState.timeLeft } : null);
      const flow = startFlows.get(sessionId);
      if (flow?.phase === 'countdown' && flow.countdownShown) {
        const startsIn = Math.max(0, Math.ceil((flow.startsAt - Date.now()) / 1000));
        socket.emit('practice:ended', { startsIn });
      }

      if (state) {
        socket.emit('game:state', { ...state, practice: flow?.phase === 'practice' });

        if (isParticipant) {
          if (hangmanSession) {
            socket.emit('mic:control', { enabled: hangmanSession.currentTurnTeamId === teamId });
          } else if (scrambleSession) {
            socket.emit('mic:control', { enabled: scrambleSession.currentTurnTeamId === teamId });
          } else if (chainSession) {
            socket.emit('mic:control', { enabled: chainSession.currentTurnTeamId === teamId });
          } else if (categoriesSession) {
            socket.emit('mic:control', { enabled: categoriesSession.currentTurnTeamId === teamId });
          } else if (trivSession) {
            socket.emit('mic:control', { enabled: true }); // both teams always active in trivia
          }
        }
      }

      const roster = await getRoster(sessionId);
      const spectatorCount = await getSpectatorCount(io, sessionId);
      const activeSession = hangmanSession ?? scrambleSession ?? chainSession;
      io.to(sessionId).emit('room:roster', {
        participants: roster.map(r => ({
          ...r,
          isOnline: !!(activeSession?.participantSockets.get(r.userId)),
        })),
        spectatorCount,
      });
    } catch (err) {
      console.error('join-room error', err);
      socket.emit('error', { message: 'Failed to join room' });
    }
  });

  socket.on('player:mic-ready', ({ sessionId }: { sessionId: string }) => {
    // Only participants report mic readiness
    if (socket.data.role !== 'participant') return;
    if (!micReadyMap.has(sessionId)) micReadyMap.set(sessionId, new Set());
    micReadyMap.get(sessionId)!.add(user.id);
    io.to(sessionId).emit('room:mic-status', {
      readyUserIds: Array.from(micReadyMap.get(sessionId)!),
    });
  });

  socket.on('hangman:guess', async ({ sessionId, letter }: { sessionId: string; letter: string }) => {
    if (!letter || typeof letter !== 'string' || letter.length !== 1) return;
    await handleHangmanGuess(io, socket, sessionId, user.id, letter);
  });

  socket.on('scramble:guess', async ({ sessionId, answer }: { sessionId: string; answer: string }) => {
    if (!answer || typeof answer !== 'string' || answer.length > 50) return;
    await handleScrambleGuess(io, socket, sessionId, user.id, answer);
  });

  socket.on('chain:guess', async ({ sessionId, word }: { sessionId: string; word: string }) => {
    if (!word || typeof word !== 'string' || word.length > 40) return;
    await handleChainGuess(io, socket, sessionId, user.id, word);
  });

  socket.on('trivia:buzz', async ({ sessionId }: { sessionId: string }) => {
    const ts = activeTrivaSessions.get(sessionId);
    if (!ts) return;
    const entry = await prisma.gameRoster.findFirst({
      where: { gameSessionId: sessionId, userId: user.id },
      select: { teamId: true },
    });
    if (!entry) return;
    handleTriviaBuzz(io, sessionId, entry.teamId);
  });

  socket.on('trivia:answer', async ({ sessionId, answer }: { sessionId: string; answer: string }) => {
    if (!answer || !['A','B','C','D'].includes(answer.toUpperCase())) return;
    const ts = activeTrivaSessions.get(sessionId);
    if (!ts) return;
    const entry = await prisma.gameRoster.findFirst({
      where: { gameSessionId: sessionId, userId: user.id },
      select: { teamId: true },
    });
    if (!entry) return;
    handleTriviaAnswer(io, sessionId, entry.teamId, answer);
  });

  socket.on('categories:guess', async ({ sessionId, answer }: { sessionId: string; answer: string }) => {
    if (!answer || typeof answer !== 'string' || answer.length > 60) return;
    const catSession = activeCategorySessions.get(sessionId);
    if (!catSession) return;
    const entry = await prisma.gameRoster.findFirst({
      where: { gameSessionId: sessionId, userId: user.id },
      select: { teamId: true },
    });
    if (!entry) return;
    handleCategoriesGuess(io, sessionId, entry.teamId, user.id, answer);
  });

  socket.on('chat:send', async ({ sessionId, message, replyTo }: {
    sessionId: string;
    message: string;
    replyTo?: { userName: string; message: string };
  }) => {
    if (!message?.trim() || message.length > 500) return;
    try {
      const saved = await prisma.chatMessage.create({
        data: { id: randomUUID(), gameSessionId: sessionId, userId: user.id, message: message.trim() },
        include: { User: { select: { fullName: true } } },
      });
      io.to(sessionId).emit('chat:message', {
        userId: user.id,
        userName: saved.User.fullName,
        message: saved.message,
        createdAt: saved.createdAt.toISOString(),
        replyTo: replyTo ?? null,
      });
    } catch {
      // ignore chat failures silently
    }
  });

  socket.on('admin:start', async ({ sessionId }: { sessionId: string }) => {
    if (!isAdmin(user)) {
      socket.emit('error', { message: 'Admin access required' });
      return;
    }
    // Already running (practice, countdown or the game itself) — ignore repeat presses
    if (startFlows.has(sessionId) || getActiveSession(sessionId)) return;

    try {
      const dbSession = await prisma.gameSession.findUnique({
        where: { id: sessionId },
        select: { gameType: true, status: true },
      });
      const gameType = dbSession?.gameType as string | undefined;

      // Practice runs once, before the game has ever started
      if (dbSession && dbSession.status !== 'IN_PROGRESS' && !practiceDone.has(sessionId)) {
        practiceDone.add(sessionId);
        startFlows.set(sessionId, { phase: 'practice', countdownShown: false, startsAt: 0 });
        try {
          await startEngine(io, sessionId, gameType, {
            practice: true,
            onPracticeEnd: () => scheduleMainGame(io, sessionId, gameType),
          });
        } catch (err) {
          startFlows.delete(sessionId);
          practiceDone.delete(sessionId);
          throw err;
        }
        return;
      }

      await startEngine(io, sessionId, gameType);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to start game';
      socket.emit('error', { message: msg });
    }
  });

  socket.on('admin:second-half', ({ sessionId }: { sessionId: string }) => {
    if (!isAdmin(user)) {
      socket.emit('error', { message: 'Admin access required' });
      return;
    }
    const gameType = activeSessions.get(sessionId)?.status === 'half_time' ? 'HANGMAN'
      : activeScrambleSessions.get(sessionId)?.status === 'half_time' ? 'WORD_SCRAMBLE'
      : activeChainSessions.get(sessionId)?.status === 'half_time' ? 'WORD_CHAIN'
      : activeCategorySessions.get(sessionId)?.currentHalf === 1 && activeCategorySessions.get(sessionId)?.halfTimeTimer ? 'BIBLE_CATEGORIES'
      : activeTrivaSessions.get(sessionId)?.currentHalf === 1 && activeTrivaSessions.get(sessionId)?.halfTimeTimer ? 'BIBLE_TRIVIA'
      : null;

    if (gameType === 'HANGMAN') startHangmanSecondHalf(io, sessionId);
    else if (gameType === 'WORD_SCRAMBLE') startScrambleSecondHalf(io, sessionId);
    else if (gameType === 'WORD_CHAIN') startChainSecondHalf(io, sessionId);
    else if (gameType === 'BIBLE_CATEGORIES') startCategoriesSecondHalf(io, sessionId);
    else if (gameType === 'BIBLE_TRIVIA') startTriviaSecondHalf(io, sessionId);
  });

  socket.on('admin:end', async ({ sessionId }: { sessionId: string }) => {
    if (!isAdmin(user)) {
      socket.emit('error', { message: 'Admin access required' });
      return;
    }
    // Ending now would save the practice scores as the result
    if (startFlows.has(sessionId)) {
      socket.emit('error', { message: 'Practice round in progress. The main game starts automatically after it.' });
      return;
    }

    const hangmanSession = activeSessions.get(sessionId);
    const scrambleSession = activeScrambleSessions.get(sessionId);
    const chainSession = activeChainSessions.get(sessionId);
    const session = hangmanSession ?? scrambleSession ?? chainSession;
    if (!session) return;

    session.status = 'completed';
    if (session.timer) clearInterval(session.timer);

    try {
      const { finalizeSession } = await import('../engine/scoreEngine');
      await finalizeSession(sessionId, null, session.teamAScore, session.teamBScore);
    } catch (err) {
      console.error('admin:end — finalizeSession failed', err);
    }

    io.to(sessionId).emit('game:ended', {
      winnerId: null,
      winnerName: null,
      teamAScore: session.teamAScore,
      teamBScore: session.teamBScore,
    });

    if (hangmanSession) activeSessions.delete(sessionId);
    else if (scrambleSession) activeScrambleSessions.delete(sessionId);
    else activeChainSessions.delete(sessionId);
  });

  socket.on('leave-room', (sessionId: string) => {
    handleLeave(io, socket, user, sessionId);
  });

  socket.on('disconnect', () => {
    const sessionId = socket.data.sessionId as string | undefined;
    if (sessionId) handleLeave(io, socket, user, sessionId);
  });
}

async function handleLeave(io: Server, socket: Socket, user: AuthUser, sessionId: string): Promise<void> {
  socket.leave(sessionId);

  const hangmanSession = activeSessions.get(sessionId);
  const scrambleSession = activeScrambleSessions.get(sessionId);
  const chainSession = activeChainSessions.get(sessionId);

  if (hangmanSession) unregisterParticipantSocket(hangmanSession, user.id);
  if (scrambleSession) unregisterScrambleParticipantSocket(scrambleSession, user.id);
  if (chainSession) unregisterChainParticipantSocket(chainSession, user.id);

  const roster = await getRoster(sessionId).catch(() => []);
  const spectatorCount = await getSpectatorCount(io, sessionId);
  const activeSession = hangmanSession ?? scrambleSession ?? chainSession;
  io.to(sessionId).emit('room:roster', {
    participants: roster.map(r => ({
      ...r,
      isOnline: !!(activeSession?.participantSockets.get(r.userId)),
    })),
    spectatorCount,
  });
}
