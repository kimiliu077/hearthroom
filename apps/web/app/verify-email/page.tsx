"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import "../account-action.css";

const API=process.env.NEXT_PUBLIC_API_URL||"http://127.0.0.1:8000";

export default function VerifyEmail(){
  const [message,setMessage]=useState("Verifying your email…");
  const [verified,setVerified]=useState(false);

  useEffect(()=>{
    let redirectTimer:number|undefined;
    const token=new URLSearchParams(location.hash.slice(1)).get("token")||"";
    history.replaceState({},"",location.pathname);
    fetch(`${API}/auth/verification/confirm`,{
      method:"POST",
      credentials:"include",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({token}),
    }).then(async response=>{
      const data=await response.json();
      if (!response.ok) {
        setMessage(data.detail||"This link is invalid or expired.");
        return;
      }
      setVerified(true);
      setMessage("Email verified. Redirecting you to sign in…");
      redirectTimer=window.setTimeout(()=>location.replace("/?mode=signin&verified=1"),1200);
    }).catch(()=>setMessage("Verification is temporarily unavailable."));
    return ()=>{ if (redirectTimer) window.clearTimeout(redirectTimer); };
  },[]);

  return <main className="account-action-shell"><section className="account-action-card">
    <Link href={verified?"/?mode=signin&verified=1":"/"}>← Hearthroom</Link>
    <h1>Email verification</h1>
    <p role="status">{message}</p>
    {verified&&<Link className="button-link" href="/?mode=signin&verified=1">Sign in now</Link>}
  </section></main>;
}
