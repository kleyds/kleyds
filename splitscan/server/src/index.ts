import { createApp } from "./app";
import { env } from "./env";

const app = createApp();

app.listen(env.port, () => {
  console.log(`SplitScan server listening on ${env.publicBaseUrl} (port ${env.port})`);
});
