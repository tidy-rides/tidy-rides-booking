export const jobSteps = [
  { label: "On way to Pickup", message: "Your Tidy Rides contractor is on the way to pick up your items." },
  { label: "Arrived at Customer Location", message: "Your contractor has arrived at your pickup location." },
  { label: "Picked Up from Customer Location", message: "Your items have been picked up. Your pickup photo is attached." },
  { label: "Arrived at Service Center", message: "Your items have arrived at the Tidy Rides service center." },
  { label: "Cleanup Completed", message: "Your cleaning is complete. We’ll let you know when your items are on their way back." },
  { label: "On Way to Drop off", message: "Your contractor is on the way to drop off your items." },
  { label: "Dropped Off at customer location", message: "Your items have been dropped off. Thank you for booking with Tidy Rides." },
] as const;

export const pickupPhotoStep = 3;
export const pickupPhotoEvent = "job-step/" + pickupPhotoStep;
export const pickupPhotoMaxBytes = 500_000;
