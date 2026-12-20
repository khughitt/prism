// One host's switch, driven over IPC: its questions go to the test, which answers
// them when it has arranged what comes next.
import { switchRenderer, TIMING } from '../../integrations/niri/switch.js';

const { timing, ...options } = JSON.parse(process.argv[2]);
const send = (message) => new Promise((resolve) => { process.send(message, resolve); });

const ask = async (question, answers) => {
  const answer = new Promise((resolve) => { process.once('message', resolve); });
  await send({ question, answers });
  return answer;
};

try {
  await switchRenderer({ ...options, timing: { ...TIMING, ...timing }, io: { ask, print: (line) => { send({ print: line }); } } });
  await send({ ended: true });
} catch (error) {
  await send({ ended: true, error: String(error.stderr || error.message) });
}
process.disconnect();
