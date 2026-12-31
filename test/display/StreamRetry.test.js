import { expect } from 'chai';
import net from 'net';
import { hostAnswers } from '../../src/display/daemon/StreamRetry.js';

describe('hostAnswers', () => {
  it('asks a stream\'s host for a connection, and only that', async () => {
    let connections = 0;
    const server = net.createServer(socket => { connections++; socket.resume(); });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    expect(await hostAnswers(`http://127.0.0.1:${port}/live`)).to.equal(true);
    expect(connections).to.equal(1);
    await new Promise(resolve => server.close(resolve));
    expect(await hostAnswers(`http://127.0.0.1:${port}/live`)).to.equal(false);
  });

  it('gives up on a host that never answers, and leaves links it cannot ask about to mpv', async () => {
    const silent = () => Object.assign(new net.Socket(), { destroy() {} });
    expect(await hostAnswers('https://a.example/live', { connect: silent, timeout: 10 })).to.equal(false);
    expect(await hostAnswers('ytdl://ytsearch:rain')).to.equal(true);
    expect(await hostAnswers('not a link')).to.equal(true);
  });
});
