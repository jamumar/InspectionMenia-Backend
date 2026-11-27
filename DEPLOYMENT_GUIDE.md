# InspectSafe Central Cloud Backend - Deployment Guide

This guide explains how to deploy the InspectSafe backend to the cloud so all surveyors' desktop apps sync with a central server for real-time team management, password resets, and shared reports.

---

## Architecture Overview

```
                      ┌───────────────────────────────────────────────┐
                      │    InspectSafe Central Cloud Backend          │
                      │    (Hosted on Render, Railway, or VPS)        │
                      │    • Port: 5000 (HTTPS on Cloud)              │
                      │    • Persistent SQLite Database (/var/data)   │
                      │    • Anthropic Claude 3.5 Sonnet Integration  │
                      │    • Resend Email API                         │
                      └───────────────────────▲───────────────────────┘
                                              │
                      ┌───────────────────────┴───────────────────────┐
                      │ HTTPS API Calls (Sync, Auth, Reports, Queues) │
                      └───────────────────────▲───────────────────────┘
                                              │
      ┌───────────────────────────────────────┼───────────────────────────────────────┐
      │                                       │                                       │
┌─────┴────────────────┐             ┌────────┴─────────────┐             ┌───────────┴──────────┐
│  Surveyor Laptop A   │             │  Surveyor Laptop B   │             │     Admin Console    │
│  InspectSafe Desktop │             │  InspectSafe Desktop │             │  InspectSafe Desktop │
└──────────────────────┘             └──────────────────────┘             └──────────────────────┘
```

---

## Option 1: 1-Click / Repository Deploy on Render (Recommended)

Render offers zero-configuration Node.js and Docker hosting with persistent storage disks.

### Steps to Deploy on Render:
1. Push this project repository to **GitHub** or **GitLab**.
2. Log into [Render Dashboard](https://dashboard.render.com).
3. Click **New +** > **Web Service**.
4. Connect your Git repository.
5. Configure the settings:
   - **Name**: `inspectsafe-api`
   - **Root Directory**: `server`
   - **Environment**: `Node` (or `Docker` using `Dockerfile`)
   - **Build Command**: `npm ci`
   - **Start Command**: `node server.js`
   - **Instance Type**: `Starter` (or free tier)
6. Add **Environment Variables** in the Render dashboard:
   - `NODE_ENV` = `production`
   - `HOST` = `0.0.0.0`
   - `PORT` = `5000`
   - `DATA_DIR` = `/var/data` (or `./data` if not using disk)
   - `ANTHROPIC_API_KEY` = *your sk-ant-api03-... key*
   - `RESEND_API_KEY` = *your re_... key*
   - `RESEND_FROM_EMAIL` = `onboarding@resend.dev` (or your verified domain email)
   - `DROPBOX_APP_KEY` = `l8isgn4nbm9epcg`
   - `DROPBOX_APP_SECRET` = `svgrzifdi7wba14`
   - `DROPBOX_REDIRECT_URI` = `https://<your-render-subdomain>.onrender.com/auth/dropbox/callback`
7. *(Optional but Recommended for Production)* Add a **Persistent Disk**:
   - Mount Path: `/var/data`
   - Size: `1 GB` (keeps the SQLite database safe across code redeployments)
8. Click **Create Web Service**.
9. Once deployed, Render will provide a public URL like:
   `https://inspectsafe-api.onrender.com`

---

## Option 2: Deploy Using Docker (Railway / Fly.io / DigitalOcean / VPS)

A production-ready [`Dockerfile`](file:///w:/report/server/Dockerfile) is provided in `server/`:

```bash
cd server
docker build -t inspectsafe-api .
docker run -d -p 5000:5000 -v inspectsafe_data:/app/data --env-file .env inspectsafe-api
```

---

## Connecting the Desktop App to Your Cloud Backend

Once your cloud backend is live:

1. Open the **InspectSafe Desktop App**.
2. Log into the **Admin Console** (e.g. `admin@inspectsafe.co.uk` / `admin123` or your credentials).
3. Navigate to **Console Settings**.
4. Under **Central Cloud Backend Engine**:
   - Paste your cloud URL into **Central Cloud API URL**:
     `https://inspectsafe-api.onrender.com`
   - Click **Test Cloud Connection** to verify connection.
   - Click **Save All Settings**.
5. All surveyors using this app will immediately connect to this cloud server for live team authentication, reports, and password queues!

---

## Dropbox Redirect URI on Dropbox Console

When using the cloud backend, make sure to add your cloud callback to the [Dropbox Developer App Console](https://www.dropbox.com/developers/apps):

- Redirect URI: `https://<your-cloud-domain>.onrender.com/auth/dropbox/callback`

