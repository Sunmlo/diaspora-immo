import {testPhonePreview} from './phone-preview.mjs'
window.testPhonePreview=testPhonePreview
import {testOpportunities} from './opportunities.mjs'
window.testOpportunities=testOpportunities
import {testQuotes} from './quotes.mjs'
window.testQuotes=testQuotes
import {testOnboarding} from './onboarding.jsx'
window.testOnboarding=testOnboarding
import {testDrafts} from './drafts.mjs'
window.testDrafts=testDrafts
import {testVisits} from './visits.mjs'
window.testVisits=testVisits
import {TrustPilot} from '../../src/TrustPilot.jsx'
import React, {useState} from 'react'
import { createRoot } from 'react-dom/client'
const COUNTRIES_ANNONCES=[{name:'Sénégal'},{name:'Cameroun'}]
const SUPABASE_KEY='anon', SUPABASE_URL='https://test.invalid'
function LoginModal({onLogin}){return <button id="login" onClick={()=>onLogin({id:window.testUser,token:window.testUser})}>Test</button>}
function Page(){const [user,s]=useState(null);return <TrustPilot countries={COUNTRIES_ANNONCES} LoginModal={LoginModal} url={SUPABASE_URL} publicKey={SUPABASE_KEY} connected={!window.visitDemo} user={user} onLogin={s}/>}
window.fetch=async (url,options)=>{
 const result=await window.sandbox({url,options})
 if(result.error)throw Error(result.error)
 return Response.json(result.data)
}
createRoot(document.getElementById('root')).render(<Page/>)
