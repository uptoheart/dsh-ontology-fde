import { startServer, setDshCtx } from './server.js'

/** 独立启动 FDE UI 服务（联调 / 截图用） */
const port = Number(process.env.DSH_FDE_PORT ?? 17340)
startServer(port)
  .then(({ url }) => {
    setDshCtx({ dshOntology: { apiVersion: 1 } })
    console.log(`[dsh-ontology-fde] standalone server: ${url}`)
  })
  .catch(err => {
    console.error('[dsh-ontology-fde] standalone start failed:', err)
    process.exitCode = 1
  })
