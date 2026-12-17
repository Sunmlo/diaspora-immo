// No fetch handler or offline storage. Private details are loaded only after sign-in.
const tag='sokile-trust-missions'
const destination=new URL('/trust/prestataire?missions=1',self.location.origin).href
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('push',event=>{
 event.waitUntil((async()=>{
  if(!await self.registration.pushManager.getSubscription())return
  await self.registration.showNotification('Sokilé Trust',{
   body:'Une nouvelle demande correspond à votre activité. Ouvrez-la pour postuler.',
   icon:'/trust/icon-192.png',tag,renotify:true
  })
 })())
})
self.addEventListener('notificationclick',event=>{
 event.notification.close()
 event.waitUntil((async()=>{
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true})
  const existing=windows.find(client=>client.url===destination)
  if(existing)return existing.focus()
  return self.clients.openWindow(destination)
 })())
})
