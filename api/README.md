# Where things are in the code

Start here to find the file behind a feature. Setup and running are in the
[main README](../README.md). Every file below begins with a comment that explains
what it does and why.

## From drone to rescue, step by step

1. **Video comes in.** `services/video/drone_ingest.py` receives live drones;
   `routers/media.py` receives uploaded videos. `services/video/feed_registry.py` plays both.
2. **The AI looks at it.** `services/detection/detection_loop.py` sends frames of every open feed
   to `routers/detect.py`, which runs the models loaded by `services/detection/yolo_model.py`.
3. **Is this person a casualty?** The models find people. `services/detection/casualty.py`
   decides who may be a casualty, from posture and from not moving.
4. **It is saved for review.** `services/detection/detection_persist.py` saves it, and
   `services/system/live_hub.py` pushes it to open screens.
5. **Command Staff verify it and dispatch.** `routers/review.py` saves the decision,
   `routers/missions.py` the mission, and `services/response/alert_service.py` sends the alerts.
6. **Responders answer.** `services/response/mission_watch.py` follows up when nobody does.

## Find a feature

API paths are inside `api/`, website paths inside `src/`.

### AI and detection

| Feature | API | Website |
|---|---|---|
| Live Monitoring | `routers/stream.py`, `services/video/video_stream.py` | `pages/command-staff/CommandStaffLiveMonitoringPage.tsx`, `components/media/LiveFeedPanel.tsx` |
| Finding people, fire and smoke | `routers/detect.py`, `services/detection/yolo_model.py` | `features/media/useLiveDetections.ts` |
| Person or casualty? | `services/detection/casualty.py` | |
| Following a person between frames | `services/detection/tracker.py`, `services/detection/egomotion.py` | |
| Camera facing down or tilted | `services/detection/camera_view_auto.py` | |
| Damage type (fire, flood, structural) | `routers/classify.py` | |
| Casualty pop-up | `services/detection/detection_persist.py` | `components/detections/CasualtyAlertPopup.tsx`, `currentCasualty.ts` |
| Detection Review | `routers/review.py`, `services/detection/detection_store.py` | `pages/command-staff/CommandStaffDetectionReviewPage.tsx` |
| Suggested priority and team size | `services/detection/casualty_assessment.py` | `features/assessment/useCasualtyAssessment.ts` |

### Video and location

| Feature | API | Website |
|---|---|---|
| Connecting a drone | `services/video/drone_ingest.py` | `components/media/ConnectDroneModal.tsx` |
| Media Library | `routers/media.py`, `services/video/media_store.py` | `pages/command-staff/CommandStaffMediaLibraryPage.tsx` |
| Uploads over 100 MB | `services/video/upload_parts.py` | `lib/partedUpload.ts` |
| GPS inside a video | `services/location/video_location.py`, `services/location/dji_meta.py` | `types/media.ts` |
| Smaller copies that keep their GPS | `scripts/small_video.py` | |
| Where a live drone is | `services/location/drone_locations.py`, `routers/drone.py` | `features/media/useDronePositions.ts` |
| Where the person is on the ground | `services/location/georef.py` | |
| Feed history | `services/video/feed_history.py` | `components/media/FeedHistoryPanel.tsx` |
| Damage Map | | `pages/command-staff/CommandStaffMapPage.tsx`, `components/map/` |

### Response

| Feature | API | Website |
|---|---|---|
| Verify and dispatch | `routers/missions.py`, `services/response/mission_store.py` | `components/detections/VerifyDispatchModal.tsx` |
| Unanswered dispatch | `services/response/mission_watch.py` | |
| SMS, push and in-app alerts | `services/response/alert_service.py`, `services/response/sms_gateway.py`, `services/response/push_gateway.py` | `features/alerts/alerts.ts` |
| Replying to a dispatch by SMS | `routers/sms_inbound.py` | |
| Response teams | `routers/teams.py`, `services/response/team_store.py` | `features/teams/`, `pages/command-staff/CommandStaffTeamPage.tsx` |
| Responder locations | `routers/responders.py`, `services/response/responder_registry.py` | `features/field-responder/useLocationSharing.ts` |
| Agencies working the same area | `routers/operations.py` | `features/operations/` |
| Incident report (CSV) | `routers/reports.py` | `pages/command-staff/CommandStaffIncidentDetailPage.tsx` |

### Accounts and system

| Feature | API | Website |
|---|---|---|
| Sign-in and passwords | `routers/auth.py`, `services/accounts/auth.py`, `services/accounts/login_limiter.py` | `features/auth/`, `pages/AuthPage.tsx` |
| Agency subscriptions (payments, warning, grace period, sign-in block) | `services/accounts/subscription.py`, `routers/records.py` (payments), `routers/deps.py` (checked on every request), `supabase/migrations/13_agency_subscription.sql` | `components/system-admin/AgencySubscriptionModal.tsx`, `components/system/SubscriptionNotice.tsx` |
| Agency registration documents | `routers/agency_documents.py` | `pages/system-admin/SystemAdminAgencyValidationDetailPage.tsx` |
| Who may change which records | `routers/records.py`, `routers/deps.py` | `db/` |
| Database connection | `services/system/supabase_db.py` | `lib/supabase.ts` |
| Live updates to every screen | `routers/live.py`, `services/system/live_hub.py` | `state/LiveUpdatesStore.tsx` |
| Health warnings | `services/system/health_monitor.py` | |

## Folders

| Folder | What is in it |
|---|---|
| `routers/` | The addresses the website and app call |
| `services/detection/` | Finding people, casualties, damage and fire, and saving what was found |
| `services/video/` | Live drone feeds, uploaded videos and recordings |
| `services/location/` | Where drones, videos and detected people are |
| `services/response/` | Missions, teams, responders and their alerts |
| `services/accounts/` | Sign-in, agencies and checks on what people enter |
| `services/system/` | Database, outgoing requests, live updates, health warnings |
| `models/` | The AI models in use; `base/` has the stock ones |
| `scripts/training/` | Preparing data, training and testing models |
| `tests/` | Automatic tests: `.venv\Scripts\python.exe -m pytest -q` |
| `data/` | Uploaded videos, evidence pictures and training images (not in git) |
| `runs/` | Training output (not in git) |
