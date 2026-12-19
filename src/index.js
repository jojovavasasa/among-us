const { TASKS, N_TASKS, N_IMPOSTORS, T_COOLDOWN } = require('./gamevariables');
const KILL_COOLDOWN_MS = T_COOLDOWN * 1000;

const PORT = 4046;

const express = require('express');
const http = require('http');
const _ = require('lodash');
const path = require('path');
const { Server } = require('socket.io');
const { v4: uuid } = require('uuid');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

let taskProgress = {};
let gameStarted = false;
let alivePlayerIds = new Set();
let impostorIds = new Set();
let killReadyAt = new Map();
let playerTaskIds = {};

app.get('/', (req, res) => {
	res.sendFile(path.join(__dirname, 'views', 'index.html'));
});

app.get('/admin', (req, res) => {
	res.sendFile(path.join(__dirname, 'views', 'admin.html'));
});

app.use('/', express.static(path.join(__dirname, 'public')));

io.on('connection', socket => {
	socket.data.name = 'Anonymous';

	console.log(
		`A user connected with role: ${socket.handshake.query.role}, total: ${
			io.of('/').sockets.size
		}`
	);

	socket.on('set-name', name => {
		if (typeof name !== 'string') {
			return;
		}

		const trimmedName = name.trim().slice(0, 24);
		socket.data.name = trimmedName || 'Anonymous';
		console.log(`Player set name: ${socket.data.name}`);
		emitPlayerList();
	});

	socket.on('disconnect', () => {
		console.log(`Player disconnected: ${socket.data.name}`);
		alivePlayerIds.delete(socket.id);
		impostorIds.delete(socket.id);
		killReadyAt.delete(socket.id);
		emitPlayerList();
	});

	socket.on('start-game', () => {
		// Get player sockets
		const players = [];
		for (const [_, socket] of io.of('/').sockets) {
			if (socket.handshake.query.role === 'PLAYER') {
				players.push(socket);
			}
		}
		const playerIds = players.map(player => player.id);
		console.log('Players:', players.map(player => player.data.name).join(', '));
		gameStarted = true;
		alivePlayerIds = new Set(playerIds);
		playerTaskIds = {};
		killReadyAt = new Map();

		// Assign impostors
		const impostors = _.shuffle(playerIds).slice(0, N_IMPOSTORS);
		impostorIds = new Set(impostors);
		for (const [id, socket] of io.of('/').sockets) {
			if (socket.handshake.query.role === 'PLAYER') {
				if (impostors.includes(id)) {
					socket.emit('role', 'Impostor');
					console.log(`${socket.data.name} is impostor`);
				} else {
					socket.emit('role', 'Crewmate');
					console.log(`${socket.data.name} is crew`);
				}
			}
		}

		// Pool of tasks so they are distributed evenly
		let shuffledTasks = [];

		// Dictionary with key as socket.id and value is array of tasks
		const playerTasks = {};

		// Assign tasks
		taskProgress = {};
		for (let i = 0; i < N_TASKS; i++) {
			for (const player of players) {
				// Make sure there's a pool of shuffled tasks
				if (shuffledTasks.length === 0) {
					shuffledTasks = _.shuffle(TASKS);
				}

				if (!playerTasks[player.id]) {
					playerTasks[player.id] = {};
					playerTaskIds[player.id] = [];
				}

				const taskId = uuid();
				playerTasks[player.id][taskId] = shuffledTasks.pop();
				playerTaskIds[player.id].push(taskId);

				if (!impostors.includes(player.id)) {
					taskProgress[taskId] = false;
				}
			}
		}

		console.log('player tasks', playerTasks);

		for (const [id, socket] of io.of('/').sockets) {
			if (playerIds.includes(id)) {
				socket.emit('tasks', playerTasks[id]);
			}
		}

		emitTaskProgress();
		emitPlayerList();
		for (const player of players) {
			player.emit('game-started');
		}
	});

	socket.on('kill', targetId => {
		if (
			!gameStarted ||
			!impostorIds.has(socket.id) ||
			!alivePlayerIds.has(socket.id) ||
			typeof targetId !== 'string'
		) {
			socket.emit('kill-result', { success: false, reason: 'Kill unavailable.' });
			return;
		}

		const now = Date.now();
		const readyAt = killReadyAt.get(socket.id) || 0;
		if (now < readyAt) {
			socket.emit('kill-result', {
				success: false,
				reason: 'Kill is on cooldown.',
				remainingMs: readyAt - now
			});
			return;
		}

		if (
			!alivePlayerIds.has(targetId) ||
			targetId === socket.id ||
			impostorIds.has(targetId)
		) {
			socket.emit('kill-result', { success: false, reason: 'Invalid target.' });
			return;
		}

		const target = io.sockets.sockets.get(targetId);
		if (!target || target.handshake.query.role !== 'PLAYER') {
			socket.emit('kill-result', { success: false, reason: 'Invalid target.' });
			return;
		}

		alivePlayerIds.delete(targetId);
		killReadyAt.set(socket.id, now + KILL_COOLDOWN_MS);

		for (const taskId of playerTaskIds[targetId] || []) {
			delete taskProgress[taskId];
		}

		target.emit('killed', { name: target.data.name });
		console.log(`${socket.data.name} killed ${target.data.name}`);
		io.emit('player-killed', {
			id: targetId,
			name: target.data.name
		});
		socket.emit('kill-result', { success: true, remainingMs: KILL_COOLDOWN_MS });
		emitPlayerList();
		emitTaskProgress();
	});

	socket.on('report', () => {
		if (!alivePlayerIds.has(socket.id) && gameStarted) {
			return;
		}
		io.emit('play-meeting');
	});

	socket.on('emergency-meeting', () => {
		if (!alivePlayerIds.has(socket.id) && gameStarted) {
			return;
		}
		io.emit('play-meeting');
	});

	socket.on('task-complete', taskId => {
		if (!alivePlayerIds.has(socket.id) && gameStarted) {
			return;
		}
		if (typeof taskProgress[taskId] === 'boolean') {
			taskProgress[taskId] = true;
		}
		emitTaskProgress();
	});

	socket.on('task-incomplete', taskId => {
		if (!alivePlayerIds.has(socket.id) && gameStarted) {
			return;
		}
		if (typeof taskProgress[taskId] === 'boolean') {
			taskProgress[taskId] = false;
		}
		emitTaskProgress();
	});
});

function emitTaskProgress() {
	const tasks = Object.values(taskProgress);
	const completed = tasks.filter(task => task).length;
	const total = tasks.length === 0 ? 0 : completed / tasks.length;
	io.emit('progress', total);

	if (total === 1) {
		io.emit('play-win');
	}
}

function emitPlayerList() {
	const players = [];
	for (const [id, player] of io.of('/').sockets) {
		if (player.handshake.query.role === 'PLAYER') {
			players.push({
				id,
				name: player.data.name,
				alive: alivePlayerIds.has(id),
				impostor: impostorIds.has(id)
			});
		}
	}
	io.emit('player-list', players);
}

server.listen(PORT, () => console.log(`Server listening on *:${PORT}`));
