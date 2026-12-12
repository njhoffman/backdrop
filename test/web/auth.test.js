import { expect } from 'chai';
import { HEADER, createToken, refusal, sameToken } from '../../src/web/auth.js';

describe('web auth', () => {
  const token = 'secret-token';
  const port = 7737;
  const request = ({ method = 'GET', host = `127.0.0.1:${port}`, cookie, origin, header } = {}) => ({
    method,
    headers: {
      host,
      ...(cookie ? { cookie } : {}),
      ...(origin ? { origin } : {}),
      ...(header ? { [HEADER]: header } : {})
    }
  });
  const url = (path = '/api/state') => new URL(path, 'http://localhost');
  const check = (options, path) => refusal(request(options), url(path), { token, port });

  it('makes long random tokens and compares them in constant time', () => {
    expect(createToken()).to.match(/^[\w-]{32}$/);
    expect(createToken()).to.not.equal(createToken());
    expect(sameToken(token, token)).to.equal(true);
    expect(sameToken('secret-tokem', token)).to.equal(false);
    expect(sameToken('short', token)).to.equal(false);
    expect(sameToken(undefined, token)).to.equal(false);
  });

  it('serves the pages and their files to anyone, and nothing else without the token', () => {
    for (const page of ['/', '/library', '/visualizer', '/config', '/status', '/search', '/static/common.js', `/?token=${token}`]) {
      expect(check({}, page), page).to.equal(null);
    }
    expect(check({ method: 'POST' }, '/')).to.include({ status: 401 });
    for (const path of ['/api/state', '/api/events', '/thumbs/5.jpg', '/previews/5.jpg', '/visualizer-shots/ring.jpg', '/static/../x']) {
      expect(check({}, path), path).to.include({ status: 401 });
    }
  });

  it('takes the token in the header, or in the address of a GET (the event stream and pictures)', () => {
    expect(check({ header: token })).to.equal(null);
    expect(check({ header: 'wrong' })).to.include({ status: 401 });
    expect(check({}, `/api/events?token=${token}`)).to.equal(null);
    expect(check({}, `/thumbs/5.jpg?v=2&token=${token}`)).to.equal(null);
    expect(check({}, '/thumbs/5.jpg?token=wrong')).to.include({ status: 401 });
    // No cookie stands in for it, whatever its name
    expect(check({ cookie: `backdrop_token=${token}` })).to.include({ status: 401 });
  });

  it('needs the header on changes: a token in the address will not do (CSRF)', () => {
    expect(check({ method: 'POST', header: token }, '/api/undo')).to.equal(null);
    expect(check({ method: 'POST' }, `/api/undo?token=${token}`)).to.include({ status: 401 });
  });

  it('answers only to its own host and origin (DNS rebinding, other sites)', () => {
    expect(check({ host: `evil.example:${port}`, header: token })).to.include({ status: 403 });
    expect(check({ host: '127.0.0.1:8000', header: token }).error).to.include(`127.0.0.1:${port}`);
    expect(check({ host: '127.0.0.1:9999', header: token })).to.include({ status: 403 });
    expect(check({ host: `localhost:${port}`, header: token })).to.equal(null);
    expect(check({ method: 'POST', header: token, origin: 'http://evil.example' })).to.include({ status: 403 });
    expect(check({ method: 'POST', header: token, origin: `http://localhost:${port}` })).to.equal(null);
  });
});
