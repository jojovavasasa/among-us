const socket = io({
	query: {
		role: 'PLAYER'
	}
});

const nameScreen$ = document.querySelector('#name-screen');
const waitingScreen$ = document.querySelector('#waiting-screen');
const nameForm$ = document.querySelector('#name-form');
const playerNameInput$ = document.querySelector('#player-name');
const playerNameDisplay$ = document.querySelector('#player-name-display');
const waitingPlayerName$ = document.querySelector('#waiting-player-name');
const game$ = document.querySelector('#game');
const emergencyMeeting$ = document.querySelector('#emergency-meeting');
const enableSound$ = document.querySelector('#enable-sound');
const progress$ = document.querySelector('#progress');
const progressBar$ = document.querySelector('.progress-bar');
const report$ = document.querySelector('#report');
const tasks$ = document.querySelector('#tasks');
const kill$ = document.querySelector('#kill');
const killCooldown$ = document.querySelector('#kill-cooldown');
const killPicker$ = document.querySelector('#kill-picker');
const killTargets$ = document.querySelector('#kill-targets');
const cancelKill$ = document.querySelector('#cancel-kill');
const deadScreen$ = document.querySelector('#dead-screen');

let isImpostor = false;
let killReadyAt = 0;
let playerList = [];
let killed = false;
let hasJoinedGame = false;
let hasGameStarted = false;

const savedName = localStorage.getItem('among-us-player-name');
if (savedName) {
	playerNameInput$.value = savedName;
	document.title = `${savedName} playing Among Us`;
}

nameForm$.addEventListener('submit', event => {
	event.preventDefault();

	const name = playerNameInput$.value.trim();
	if (!name) {
		playerNameInput$.setCustomValidity('Please enter a name.');
		playerNameInput$.reportValidity();
		return;
	}

	localStorage.setItem('among-us-player-name', name);
	socket.emit('set-name', name);
	playerNameDisplay$.textContent = `Playing as ${name}`;
	waitingPlayerName$.textContent = `Welcome, ${name}.`;
	document.title = `${name} | Among Us`;
	nameScreen$.hidden = true;
	if (hasGameStarted) {
		game$.hidden = false;
	} else {
		waitingScreen$.hidden = false;
	}
	hasJoinedGame = true;
});

playerNameInput$.addEventListener('input', () => {
	playerNameInput$.setCustomValidity('');
});

report$.addEventListener('click', () => {
	socket.emit('report');
});

emergencyMeeting$.addEventListener('click', () => {
	socket.emit('emergency-meeting');
	emergencyMeeting$.style.display = 'none';
});

kill$.addEventListener('click', () => {
	if (Date.now() < killReadyAt || killed) {
		return;
	}

	killTargets$.replaceChildren();
	const targets = playerList.filter(
		player => player.alive && !player.impostor && player.id !== socket.id
	);

	if (targets.length === 0) {
		return;
	}

	for (const target of targets) {
		const button = document.createElement('button');
		button.type = 'button';
		button.textContent = target.name;
		button.addEventListener('click', () => {
			killPicker$.hidden = true;
			socket.emit('kill', target.id);
		});
		killTargets$.appendChild(button);
	}

	killPicker$.hidden = false;
});

cancelKill$.addEventListener('click', () => {
	killPicker$.hidden = true;
});

socket.on('tasks', tasks => {
	// Remove existing tasks
	while (tasks$.firstChild) {
		tasks$.removeChild(tasks$.firstChild);
	}

	for (const [taskId, task] of Object.entries(tasks)) {
		const task$ = document.createElement('li');
		const label$ = document.createElement('label');

		const checkbox$ = document.createElement('input');
		checkbox$.type = 'checkbox';
		// checkbox.name = "name";
		// checkbox.value = "value";
		// checkbox.id = "id";
		checkbox$.onchange = event => {
			console.log('checkbox change', event.target.checked);
			if (event.target.checked) {
				socket.emit('task-complete', taskId);
			} else {
				socket.emit('task-incomplete', taskId);
			}
		};

		label$.appendChild(checkbox$);
		label$.appendChild(document.createTextNode(task));

		task$.appendChild(label$);
		tasks$.appendChild(task$);
	}
});

socket.on('role', role => {
	hideRole();
	isImpostor = role === 'Impostor';
	killed = false;
	kill$.hidden = !isImpostor;
	const role$ = document.createElement('a');
	role$.classList.add('role');
	role$.appendChild(
		document.createTextNode(`You are a(n) ${role}. Click to dismiss.`)
	);
	role$.onclick = () => hideRole();

	document.body.appendChild(role$);
});

function hideRole() {
	document
		.querySelectorAll('.role')
		.forEach(element => (element.style.display = 'none'));
}

socket.on('progress', progress => {
	progress$.innerHTML = (progress * 100).toFixed(0);
	progressBar$.style.width = `${progress * 100}%`;
});

socket.on('player-list', players => {
	playerList = players;
});

socket.on('game-started', () => {
	hasGameStarted = true;
	killed = false;
	killReadyAt = 0;
	kill$.disabled = false;
	killCooldown$.textContent = '';
	killPicker$.hidden = true;
	deadScreen$.hidden = true;
	emergencyMeeting$.style.display = '';

	if (hasJoinedGame) {
		waitingScreen$.hidden = true;
		game$.hidden = false;
	}
});

socket.on('killed', () => {
	killed = true;
	killPicker$.hidden = true;
	game$.hidden = true;
	deadScreen$.hidden = false;
	playSound(SOUNDS.kill);
});

socket.on('kill-result', result => {
	if (!result.success) {
		return;
	}

	playSound(SOUNDS.kill);
	killReadyAt = Date.now() + result.remainingMs;
	updateKillCooldown();
});

function updateKillCooldown() {
	const remaining = Math.max(0, killReadyAt - Date.now());
	kill$.disabled = remaining > 0;
	killCooldown$.textContent = remaining > 0
		? ` ${Math.ceil(remaining / 1000)}`
		: '';

	if (remaining > 0) {
		setTimeout(updateKillCooldown, 250);
	}
}

/**
 * Sounds
 */

async function wait(milliseconds) {
	await new Promise(resolve => {
		setTimeout(() => resolve(), milliseconds);
	});
}

const soundPlayer = new Audio();
const SOUNDS = {
	meeting: '/sounds/meeting.mp3',
	kill: '/sounds/kill.mp3',
	sabotage: '/sounds/sabotage.mp3',
	start: '/sounds/start.mp3',
	sussyBoy: '/sounds/sussy-boy.mp3',
	voteResult: '/sounds/vote-result.mp3',
	youLose: '/sounds/you-lose.mp3',
	youWin: '/sounds/you-win.mp3'
};

socket.on('play-meeting', async () => {
	await playSound(SOUNDS.meeting);
	await wait(2000);
	await playSound(SOUNDS.sussyBoy);
});

socket.on('play-win', async () => {
	await playSound(SOUNDS.youWin);
});

enableSound$.addEventListener('click', async () => {
	console.log('enable sound');
	enableSound$.style.display = 'none';
	soundPlayer.play();
});

async function playSound(url) {
	soundPlayer.src = url;
	await soundPlayer.play();
}
