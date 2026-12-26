// Makes a credential manager's proxy the only thing a container can connect to.
//
// The agent's container has no network. It shares the empty network of a small relay container,
// where one port leads to a Unix socket. A second relay, which the agent cannot see, takes
// what comes out of that socket to the manager on this machine:
//
//   agent → 127.0.0.1:PORT in "out" → socket in a volume → "relay" → manager → allowed websites
//
// So there is no route to the internet, to this machine or to other devices that could be used
// by leaving out the proxy settings.

import { line, q } from '../shell.ts';

export const WAY_OUT_SCRIPT = 'way-out.sh';
/** socat and nothing else, 4 MB. The image Varlock's own Docker set-up uses. */
const RELAY_IMAGE = 'docker.io/alpine/socat:1.8.0.0';
/** Label on the agent's container that names its way out, so it can be removed with it. */
export const BEHIND = 'serebro.behind';
/** The port on which the agent finds the manager, inside. */
export const WAY_OUT_PORT = 47800;
const PROXY = `http://127.0.0.1:${WAY_OUT_PORT}`;

/** Where the container finds the manager's certificates: outside any home folder, which it may not be allowed to enter. */
export const CERTS_INSIDE = '/serebro-certs';
/** Every program has its own variable for them. */
const CERT_VARS = ['SSL_CERT_FILE', 'CURL_CA_BUNDLE', 'REQUESTS_CA_BUNDLE', 'GIT_SSL_CAINFO', 'CARGO_HTTP_CAINFO', 'DENO_CERT', 'NODE_EXTRA_CA_CERTS'];

/** Settings the agent's container needs to find the way out. */
export function wayOutEnv(): string[] {
	const local = 'localhost,127.0.0.1,::1';
	return [
		...['HTTPS_PROXY', 'HTTP_PROXY', 'https_proxy', 'http_proxy'].map((k) => `${k}=${PROXY}`),
		`NO_PROXY=${local}`,
		`no_proxy=${local}`,
		// Node.js ignores the others without it.
		'NODE_USE_ENV_PROXY=1',
		...CERT_VARS.map((k) => `${k}=${CERTS_INSIDE}/all.pem`)
	];
}

export const wayOutSetup = (engine: string) => ({
	title: 'Get the relay image (first time only)',
	command: `${engine} image inspect ${RELAY_IMAGE} >/dev/null 2>&1 || ${engine} pull ${RELAY_IMAGE}`
});

/**
 * The script that sets the relays up, runs `command` and removes them again. `command` is shell
 * text. It can use $out, the container whose network to join, $certs, the folder to share
 * read-only at CERTS_INSIDE, and $mode, the script's first argument. The other arguments go after it.
 */
export function wayOutScript(o: { engine: 'docker' | 'podman'; name: string; platform: NodeJS.Platform; command: string }): string {
	const { engine, platform } = o;
	const linux = platform === 'linux';
	// On a Mac containers run in a virtual machine, which has a name for the machine around it.
	const host = linux ? '127.0.0.1' : engine === 'podman' ? 'host.containers.internal' : 'host.docker.internal';
	const helper = line(
		'run', '-d', '--rm', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--security-opt', 'label=disable', '--label', `serebro.way-out=${o.name}`
	);
	const socket = '/way-out/s';
	return `#!/bin/sh
# Made by Serebro. Do not edit: it is written again before every run.
# Starts a container whose only connection is the credential manager. See the note in the access panel.
set -u
engine=${engine}
mode=$1
shift
label=serebro.way-out=${q(o.name)}
port=\${SEREBRO_KEY_PROXY##*:}
certs=\${SSL_CERT_FILE%/*}
out=${q(o.name)}-out-$$
relay=${q(o.name)}-relay-$$

# Helpers of runs that were killed. Their names end in the number of the process that made them.
over() { kill -0 "\${1##*-}" 2>/dev/null && return 1; return 0; }
# The agent's own container, which can outlive the program that started it.
agent() { for a in $("$engine" ps -aq --filter "label=${BEHIND}=$1"); do "$engine" rm -f "$a" >/dev/null 2>&1; done; }
for c in $("$engine" ps -a --filter "label=$label" --format '{{.Names}}'); do over "$c" && agent "$c" && "$engine" rm -f "$c" >/dev/null 2>&1; done
for v in $("$engine" volume ls -q --filter "label=$label"); do over "$v" && "$engine" volume rm "$v" >/dev/null 2>&1; done

child=
tidy() {
	trap '' INT TERM HUP
	agent "$out"
	"$engine" rm -f "$out" "$relay" >/dev/null 2>&1
	"$engine" volume rm "$out" >/dev/null 2>&1
}
trap tidy EXIT
trap '[ -n "$child" ] && kill -TERM "$child" 2>/dev/null || exit 143' TERM HUP INT
fail() { echo "serebro: $1" >&2; exit 1; }

"$engine" volume create --label "$label" "$out" >/dev/null || fail 'could not make a volume for the way out'
"$engine" ${helper}${linux ? ' --network host' : ''} --name "$relay" --mount "type=volume,source=$out,target=/way-out" ${RELAY_IMAGE} \\
	UNIX-LISTEN:${socket},fork "TCP:${host}:$port" >/dev/null || fail 'could not start the relay to the credential manager'
"$engine" ${helper} --network none --hostname sandbox --add-host sandbox:127.0.0.1 --name "$out" --mount "type=volume,source=$out,target=/way-out" ${RELAY_IMAGE} \\
	TCP-LISTEN:${WAY_OUT_PORT},bind=127.0.0.1,fork,reuseaddr UNIX-CONNECT:${socket} >/dev/null || fail 'could not start the way out'
"$engine" exec "$relay" socat -u OPEN:/dev/null "TCP:${host}:$port,connect-timeout=5" 2>/dev/null ||
	fail '${engine === 'docker' ? 'Docker' : 'Podman'} cannot reach the credential manager on this machine. ${linux ? 'It must run on this machine itself, not in a virtual machine or elsewhere.' : 'It must run on this machine.'}'
tries=0
until "$engine" exec "$out" test -S ${socket} 2>/dev/null; do
	tries=$((tries + 1))
	[ $tries -lt 50 ] || fail 'the way out did not open'
	sleep 0.1
done

# In the background, so a signal can be passed on. A shell takes the terminal away from such a
# program, so it is handed over by another number.
exec 3<&0
${o.command} "$@" <&3 3<&- &
child=$!
wait "$child"
code=$?
# A signal ends the wait early. The program may still be finishing.
while kill -0 "$child" 2>/dev/null; do wait "$child"; code=$?; done
exit $code
`;
}
