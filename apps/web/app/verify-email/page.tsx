"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import "../account-action.css";
const API=process.env.NEXT_PUBLIC_API_URL||"http://127.0.0.1:8000";
export default function VerifyEmail(){const [message,setMessage]=useState("Verifying your email…");useEffect(()=>{const token=new URLSearchParams(location.hash.slice(1)).get("token")||"";history.replaceState({},"",location.pathname);fetch(`${API}/auth/verification/confirm`,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({token})}).then(async r=>{const d=await r.json();setMessage(r.ok?"Email verified. You can sign in now.":d.detail||"This link is invalid or expired.")}).catch(()=>setMessage("Verification is temporarily unavailable."));},[]);return <main className="account-action-shell"><section className="account-action-card"><Link href="/">← CommonRoom</Link><h1>Email verification</h1><p role="status">{message}</p></section></main>}
