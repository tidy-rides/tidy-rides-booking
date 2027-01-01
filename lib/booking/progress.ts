export const jobSteps = [
  { label: "On way to Pickup", message: "Your Tidy Rides cleaner is on the way to pick up your items." },
  { label: "Arrived at Customer Location", message: "Your cleaner has arrived at your pickup location." },
  { label: "Picked Up from Customer Location", message: "Your items have been picked up." },
  { label: "Begin Cleaning", message: "Your items have arrived at the Tidy Rides service center." },
  { label: "Cleaning Completed", message: "Your cleaning is complete. We’ll let you know when your items are on their way back." },
  { label: "On Way to Drop off", message: "Your cleaner is on the way to drop off your items." },
  { label: "Dropped Off at customer location", message: "Your items have been dropped off. Thank you for booking with Tidy Rides." },
] as const;

export const pickupPhotoStep = 3;
export const pickupPhotoEvent = "job-step/" + pickupPhotoStep;
export const pickupPhotoMaxBytes = 500_000;

export const jobPhotoMaxBytes = 65_000;
export const jobPhotoMaxCount = 10;
export function jobPhotoKind(step: number): "cleaning" | "dropoff" | null {
  return step === 5 ? "cleaning" : step === 7 ? "dropoff" : null;
}
