const apiPort = process.env.OUTPOST_API_PORT ?? '8080';

export default {
  '/api': {
    target: `http://localhost:${apiPort}`,
    secure: false,
  },
};
