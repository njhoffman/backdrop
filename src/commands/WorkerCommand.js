import { resolveHost, sshClient } from '../offload/jobs.js';
import { offloadSwitches } from '../offload/switches.js';
import { hello, runWorker } from '../offload/worker.js';
import { setJsonOutput } from '../utils/output.js';

// `backdrop worker` (hidden): encodes for a daemon on another machine, which runs it over SSH
// (src/offload/RemoteEncoder.js). stdout carries only the protocol's JSON lines; everything else goes to stderr.
// SIGTERM (`backdrop offload stop`) ends the job, telling the client.
export class WorkerCommand {
  constructor(config, database, logger, {
    version, input = process.stdin, output = process.stdout, run = runWorker, signals = process, env = process.env, resolve = resolveHost
  } = {}) {
    Object.assign(this, { config, database, logger, version, input, output, signals, env, resolve });
    this.runWorker = run;
  }

  get accepting() {
    return offloadSwitches(this.database, this.config.get()).accept.on;
  }

  async run(options = {}) {
    setJsonOutput(true);
    const config = this.config.get();
    if (options.hello) {
      this.output.write(`${JSON.stringify(await hello(config, { version: this.version, accepting: this.accepting }))}\n`);
      return 0;
    }
    const stop = new AbortController();
    const onTerm = () => stop.abort();
    this.signals.once('SIGTERM', onTerm);
    const address = sshClient(this.env);
    let code;
    try {
      code = await this.runWorker({
        config, input: this.input, output: this.output, logger: this.logger, accepting: this.accepting, stop: stop.signal,
        client: { name: await this.resolve(address), address }
      });
    } finally {
      this.signals.off('SIGTERM', onTerm);
    }
    // An open stdin (the client's heartbeats) would keep the process alive after the job
    this.input.destroy?.();
    if (code) process.exitCode = code;
    return code;
  }
}
