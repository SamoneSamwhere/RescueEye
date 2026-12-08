/**
 * In-app help, one set per role. Kept short on purpose: people open it in the
 * middle of something, so a guide is at most five short steps and one tip,
 * using the exact names of the buttons they will see.
 *
 * A guide's `id` is its link on the Help page (#detection-review), so keep ids stable.
 */
import {
  Building2,
  Check,
  CircleCheck,
  FileSearch,
  History,
  KeyRound,
  Map,
  MapPin,
  MonitorPlay,
  Navigation,
  Plane,
  ScanSearch,
  ShieldCheck,
  Smartphone,
  UserCog,
  UserPlus,
  Video,
} from 'lucide-react'
import type { ComponentType } from 'react'
import type { UserRole } from '../../types/user'

type Icon = ComponentType<{ className?: string }>

export interface Guide {
  id: string
  title: string
  icon: Icon
  steps: string[]
  /** The one thing worth knowing that is not a step. */
  tip?: string
}

export interface HelpEntry {
  term: string
  meaning: string
}

export interface RoleHelp {
  /** The job from start to finish, in two or three words a step. */
  flow: { label: string; icon: Icon }[]
  guides: Guide[]
  /** Common problems and what to do. */
  problems: HelpEntry[]
  words: HelpEntry[]
}

const COMMAND_STAFF: RoleHelp = {
  flow: [
    { label: 'Connect a drone', icon: Plane },
    { label: 'Watch live', icon: MonitorPlay },
    { label: 'Verify or reject', icon: ScanSearch },
    { label: 'Incident closes', icon: ShieldCheck },
  ],
  guides: [
    {
      id: 'drones',
      title: 'Connect a drone',
      icon: Plane,
      steps: [
        'On Drones, press Register Drone.',
        'Press Connect Drone on its card and copy the address.',
        'In DJI Fly, open Transmission → Live Streaming Platforms → RTMP.',
        'Paste the address and start streaming.',
      ],
      tip: 'The phone must be on the same Wi-Fi as this computer.',
    },
    {
      id: 'live-monitoring',
      title: 'Watch live video',
      icon: MonitorPlay,
      steps: ['Open Live Monitoring.', 'Keep AI detection on.', 'Press Stop Feed when you are done.'],
      tip: 'Red box: possible casualty. Green: looks fine. Orange: fire. Grey: smoke.',
    },
    {
      id: 'detection-review',
      title: 'Review a detection',
      icon: ScanSearch,
      steps: [
        'Open Detection Review and pick one from the queue.',
        'Check the photo. If it says Unlocated, press Pinpoint Location, click the map where it is, and confirm.',
        'Casualty: press Verify & Dispatch to alert the nearest team. It stays in the queue until a responder accepts.',
        'Damage: press Verify Damage. No one is dispatched.',
        'Wrong: press Reject and say why.',
      ],
    },
    {
      id: 'media-library',
      title: 'Upload a video',
      icon: Video,
      steps: [
        'On Media Library, press Add Video.',
        'Choose the video and the drone that recorded it.',
        'Press Upload. You can keep working, but keep this tab open.',
      ],
      tip: 'Use the original file. Edited or chat-app copies usually lose their GPS.',
    },
    {
      id: 'incidents',
      title: 'Follow an incident',
      icon: ShieldCheck,
      steps: ['Open Incidents and pick one.', 'Check the responders’ progress.', 'Casualty: it closes by itself once every responder who accepted completes the rescue.', 'Damage: press Close Incident when it is dealt with.'],
    },
    {
      id: 'damage-map',
      title: 'Read the Damage Map',
      icon: Map,
      steps: [
        'Red: incidents. Yellow: detections.',
        'Circle with a person: casualty. Square with a warning sign: damage.',
        'Light blue: your responders. Purple: drones.',
        'Click a numbered bubble to split it up.',
      ],
    },
  ],
  problems: [
    { term: 'Stream unavailable', meaning: 'Check that the phone is streaming on the same Wi-Fi, then press Retry stream.' },
    { term: 'No boxes on the video', meaning: 'Check that AI detection is on. An empty scene shows no boxes.' },
    { term: 'A detection has no location', meaning: 'DJI Fly sends no GPS. Open it in Detection Review and press Pinpoint Location.' },
    { term: 'People walking are flagged', meaning: 'Reject them. It can happen for a few seconds after the camera tilts.' },
    { term: 'Upload refused', meaning: 'The video was filmed too far from the incident or has no GPS. Try adding its DJI .SRT file.' },
  ],
  words: [
    { term: 'Detection', meaning: 'Something the AI found. Not confirmed yet.' },
    { term: 'Verify', meaning: 'You confirm it is real.' },
    { term: 'Incident', meaning: 'A verified detection.' },
    { term: 'Confidence', meaning: 'How sure the AI is.' },
    { term: 'Lead organization', meaning: 'The agency working in an area the longest.' },
  ],
}

const FIELD_RESPONDER: RoleHelp = {
  flow: [
    { label: 'Accept', icon: Check },
    { label: 'Navigate', icon: Navigation },
    { label: 'Arrive', icon: MapPin },
    { label: 'Complete', icon: CircleCheck },
  ],
  guides: [
    {
      id: 'missions',
      title: 'Respond to an alert',
      icon: Navigation,
      steps: [
        'Open the alert and tap Accept or Decline.',
        'Tap Start Navigation.',
        'Tap Arrive On-Site when you get there.',
        'Tap Report Rescue Complete when done, then Yes, Complete.',
      ],
      tip: 'If you decline, the next nearest responder is sent.',
    },
    {
      id: 'first-time',
      title: 'Set up the app',
      icon: Smartphone,
      steps: ['Sign in with the login from your Agency Admin.', 'Allow location.', 'Allow notifications.'],
    },
    {
      id: 'pilot',
      title: 'Fly the drone',
      icon: Plane,
      steps: [
        'On Home, find the Drone pilot card.',
        'Type the drone’s name and tap I’m flying it.',
        'Tap Stop — I’ve landed when you land.',
      ],
      tip: 'Your phone’s location is used as the drone’s.',
    },
  ],
  problems: [
    { term: 'Alerts are not arriving', meaning: 'Allow notifications for RescueEye and check that you are signed in.' },
    { term: 'Cannot sign in', meaning: 'Check the Server address on the sign-in screen. Ask Command Staff if unsure.' },
  ],
  words: [],
}

const AGENCY_ADMIN: RoleHelp = {
  flow: [
    { label: 'Add personnel', icon: UserPlus },
    { label: 'Share their login', icon: KeyRound },
    { label: 'Track missions', icon: History },
  ],
  guides: [
    {
      id: 'add-personnel',
      title: 'Add personnel',
      icon: UserPlus,
      steps: [
        'On Manage Personnel, press Add Personnel.',
        'Fill in their ID card and choose a role.',
        'Set a temporary password and press Add Personnel.',
        'Give them their email and password privately.',
      ],
    },
    {
      id: 'personnel',
      title: 'Turn an account on or off',
      icon: UserCog,
      steps: ['On Manage Personnel, find the person.', 'Press Deactivate or Activate.'],
      tip: 'Deactivating stops them signing in. Nothing is deleted.',
    },
  ],
  problems: [
    { term: 'Email already exists', meaning: 'Search for it in Manage Personnel. The account may be inactive.' },
  ],
  words: [
    { term: 'Command Staff', meaning: 'Run the console and send responders.' },
    { term: 'Field Responder', meaning: 'Goes to casualties using the phone app.' },
    { term: 'Inactive', meaning: 'Cannot sign in.' },
  ],
}

const SYSTEM_ADMIN: RoleHelp = {
  flow: [
    { label: 'Open a registration', icon: Building2 },
    { label: 'Check documents', icon: FileSearch },
    { label: 'Accept or reject', icon: ShieldCheck },
  ],
  guides: [
    {
      id: 'validation',
      title: 'Review a registration',
      icon: FileSearch,
      steps: [
        'On Agency Validation, press Review.',
        'Click each document to check it.',
        'Press Accept, Reject or Request Resubmission.',
      ],
      tip: 'The agency sees the reason you give.',
    },
    {
      id: 'manage-agency',
      title: 'Turn an agency on or off',
      icon: Building2,
      steps: ['Open Manage Agency.', 'Press Deactivate or Activate.'],
      tip: 'Deactivating stops the whole agency signing in. Nothing is deleted.',
    },
  ],
  problems: [],
  words: [
    { term: 'Pending Review', meaning: 'Waiting for your decision.' },
    { term: 'Needs Resubmission', meaning: 'Waiting for the agency’s corrections.' },
  ],
}

export const HELP_BY_ROLE: Record<UserRole, RoleHelp> = {
  COMMAND_STAFF,
  FIELD_RESPONDER,
  AGENCY_ADMIN,
  SYSTEM_ADMIN,
}
