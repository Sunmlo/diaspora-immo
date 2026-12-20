// Memory-only Trust previews must not mount the immobilier App: its effects
// refresh authentication and read live listings, even before a child renders.
export function trustDemoRoute({pathname,hostname,search,mode,development=false}){
 const path=pathname.replace(/\/$/,'')
 const forced=new URLSearchParams(search).get('demo')==='1'
 const isolated=mode==='trust-test'
 if(path==='/trust'&&(forced||!isolated))return 'pilot'
 if(path==='/trust/prestataire'&&(forced||/\.vercel\.app$/i.test(hostname)||development&&!isolated))return 'provider'
 return null
}
