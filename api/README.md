# Where things are in the code

Start here to find the file behind a feature. Setup and running are in the
[main README](../README.md). Every file below begins with a comment that explains
what it does and why.

## From drone to rescue, step by step

1. **Video comes in.** `services/drone_ingest.py` receives live drones;
   `routers/media.py` receives uploaded videos. `services/feed_registry.py` plays both.
2. **The AI looks at it.** `services/detection_loop.py` sends frames of every open feed
   to `routers/detect.py`, which runs the models loaded by `services/yolo_model.py`.
3. **Is this person a casualty?** The models find people. `services/casualty.py`
   decides who may be a casualty, from posture and from not moving.
4. **It is saved for review.** `services/detection_persist.py` saves it, and
   `services/live_hub.py` pushes it to open screens.
5. **Command Staff verify it and dispatch.** `routers/review.py` saves the decision,
   `routers/missions.py` the mission, and `services/alert_service.py` sends the alerts.
6. **Responders answer.** `services/mission_watch.py` follows up when nobody does.

## Find a feature

API paths are inside `api/`, website paths inside `src/`.

### AI and detection

| Feature | API | Website |
|---|---|---|
| Live Monitoring | `routers/stream.py`, `services/video_stream.py` | `pages/CommandStaffLiveMonitoringPage.tsx`, `components/media/LiveFeedPanel.tsx` |
| Finding people, fire and smoke | `routers/detect.py`, `services/yolo_model.py` | `features/media/useLiveDetections.ts` |
| Person or casualty? | `services/casualty.py` | |
| Following a person between frames | `services/tracker.py`, `services/egomotion.py` | |
| Camera facing down or tilted | `services/camera_view_auto.py` | |
| Damage type (fire, flood, structural) | `routers/classify.py` | |
| Casualty pop-up | `services/detection_persist.py` | `components/detections/CasualtyAlertPopup.tsx`, `currentCasualty.ts` |
| Detection Review | `routers/review.py`, `services/detection_store.py` | `pages/CommandStaffDetectionReviewPage.tsx` |
| Suggested priority and team size | `services/casualty_assessment.py` | `features/assessment/useCasualtyAssessment.ts` |

### Video and location

| Feature | API | Website |
|---|---|---|
| Connecting a drone | `services/drone_ingest.py` | `components/media/ConnectDroneModal.tsx` |
| Media Library | `routers/media.py`, `services/media_store.py` | `pages/CommandStaffMediaLibraryPage.tsx` |
| Uploads over 100 MB | `services/upload_parts.py` | `lib/partedUpload.ts` |
| GPS inside a video | `services/video_location.py`, `services/dji_meta.py` | `types/media.ts` |
| Smaller copies that keep their GPS | `scripts/small_video.py` | |
| Where a live drone is | `services/drone_locations.py`, `routers/drone.py` | `features/media/useDronePositions.ts` |
| Where the person is on the ground | `services/georef.py` | |
| Feed history | `services/feed_history.py` | `components/media/FeedHistoryPanel.tsx` |
| Damage Map | | `pages/CommandStaffMapPage.tsx`, `components/map/` |

### Response

| Feature | API | Website |
|---|---|---|
| Verify and dispatch | `routers/missions.py`, `services/mission_store.py` | `components/detections/VerifyDispatchModal.tsx` |
| Unanswered dispatch | `services/mission_watch.py` | |
| SMS, push and in-app alerts | `services/alert_service.py`, `services/sms_gateway.py`, `services/push_gateway.py` | `features/alerts/alerts.ts` |
| Replying to a dispatch by SMS | `routers/sms_inbound.py` | |
| Response teams | `routers/teams.py`, `services/team_store.py` | `features/teams/`, `pages/CommandStaffTeamPage.tsx` |
| Responder locations | `routers/responders.py`, `services/responder_registry.py` | `features/field-responder/useLocationSharing.ts` |
| Agencies working the same area | `routers/operations.py` | `features/operations/` |
| Incident report (CSV) | `routers/reports.py` | `pages/CommandStaffIncidentDetailPage.tsx` |

### Accounts and system

| Feature | API | Website |
|---|---|---|
| Sign-in and passwords | `routers/auth.py`, `services/auth.py`, `services/login_limiter.py` | `features/auth/`, `pages/AuthPage.tsx` |
| Agency registration documents | `routers/agency_documents.py` | `pages/SystemAdminAgencyValidationDetailPage.tsx` |
| Who may change which records | `routers/records.py`, `routers/deps.py` | `db/` |
| Database connection | `services/supabase_db.py` | `lib/supabase.ts` |
| Live updates to every screen | `routers/live.py`, `services/live_hub.py` | `state/LiveUpdatesStore.tsx` |
| Health warnings | `services/health_monitor.py` | |

## Folders

| Folder | What is in it |
|---|---|
| `routers/` | The addresses the website and app call |
| `services/` | The work behind them |
| `models/` | The AI models in use; `base/` has the stock ones |
| `scripts/training/` | Preparing data, training and testing models |
| `tests/` | Automatic tests: `.venv\Scripts\python.exe -m pytest -q` |
| `data/` | Uploaded videos, evidence pictures and training images (not in git) |
| `runs/` | Training output (not in git) |
