# Student revision workspace

Use Node 24 and npm. Run `npm ci`, `npm run lint`, `npm test`, then `npm run build`. Serve the full app with `NODE_ENV=production npm start`. The static Vite preview does not serve the API.

## Environment

- The original repository omits `firebase-applet-config.json`. Guest mode works locally. For accounts, provide the existing Firebase **web app** configuration with the correct project ID and Firestore database ID at the repository root before building and at server runtime. Do not use a service account file. The config file is ignored by Git.
- Review and deploy the Firestore rules to the existing database after staging tests. The new owner-only journal document at `users/{uid}/revision/journal` stores the planner, recent activity, notes, flags, folders and sketches. The latest journal write wins. Concurrent offline editing on different devices can overwrite changes. Highlights and viewer preferences stay on the current browser. Guest data is shared by users of the same browser profile.
- Set `GEMINI_API_KEY` on the server for tutoring. Never insert this key into the browser bundle.
- The syllabus module was absent from the repository. The replacement uses catalogue identifiers, existing tests and fallback labels. Check topic names, component mappings and syllabus year cutoffs against the original project before release. The bundled catalogue contains four AS/A subjects. Unlabelled difficulty remains unclassified.
- Practice saves locally as answers change. Verified accounts additionally send debounced drafts to Firestore. A timed session uses elapsed wall time and checks expiry when reopened. Mixed exams freeze MCQs at expiry and require a manual marking step for written work. This is a personal revision timer, not a proctored exam. Test length by time uses an estimate. Missing keys and unmarked written work do not contribute to the score.
- The archive landing page uses a lightweight summary. Yearly browsing requests the paper index. Study screens fetch versioned pages of questions for local filtering. The original catalogue endpoint remains available.

## Staging checklist

1. Check a verified account on two browsers. Test notes, bookmarks, an incomplete test and a completed test, including an interrupted connection.
2. Check a real paper with multiple variants and its key, zoom, page restoration, mobile pane switching and the tutor. Check exam mode hides solutions.
3. Confirm admin changes to topics and availability still apply. Test owner isolation and account deletion with the Firebase emulator before deploying the rules.
