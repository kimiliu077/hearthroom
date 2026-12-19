"use client";
import { FormEvent, useState } from "react";
import Link from "next/link";
import "../account-action.css";
const API=process.env.NEXT_PUBLIC_API_URL||"http://127.0.0.1:8000";
export default function ForgotPassword(){const [message,setMessage]=useState("");const submit=async(e:FormEvent<HTMLFormElement>)=>{e.preventDefault();const email=new FormData(e.currentTarget).get("email");try{await fetch(`${API}/auth/password/forgot`,{method:"POST",credentials:"include",headers:{"Content-Type":"application/json"},body:JSON.stringify({email})});setMessage("If an account exists, a reset link has been sent.");}catch{setMessage("The reset link could not be sent. Check your connection and try again.");}};return <main className="account-action-shell"><form className="account-action-card" onSubmit={submit}><Link href="/">← Hearthroom</Link><h1>Reset your password</h1><p>Enter your account email. For privacy, the response is the same whether or not an account exists.</p><input className="field" name="email" type="email" autoComplete="email" required/>{message&&<p role="status">{message}</p>}<button>Send reset link</button></form></main>}
