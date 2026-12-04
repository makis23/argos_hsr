"""
Seasonality Detection and Adjustment Utilities
==============================================
Functions to detect and adjust for seasonal patterns in test data
"""

import pandas as pd
import numpy as np
from datetime import datetime


def detect_seasonality(df, date_col='date', metric_col='conversions'):
    """
    Detect seasonal patterns in the data
    
    Args:
        df: DataFrame with date and metric columns
        date_col: Name of date column
        metric_col: Name of metric column to analyze
        
    Returns:
        dict with seasonality factors by period:
        {
            'monthly': {1: 0.9, 2: 0.85, ...},  # January=0.9x average
            'weekly': {1: 1.1, 2: 1.05, ...},   # Week 1 of month=1.1x average
            'overall_avg': 100.5
        }
    """
    df = df.copy()
    df[date_col] = pd.to_datetime(df[date_col])
    
    # Extract time components
    df['month'] = df[date_col].dt.month
    df['week_of_month'] = df[date_col].dt.day.apply(lambda x: (x-1)//7 + 1)
    df['week_of_year'] = df[date_col].dt.isocalendar().week
    
    # Calculate overall average (handle zero division)
    overall_avg = df[metric_col].mean()
    if overall_avg == 0:
        # If no data, return default seasonality (all months = 1.0)
        monthly_seasonality = {i: 1.0 for i in range(1, 13)}
        weekly_seasonality = {i: 1.0 for i in range(1, 5)}
        return {
            'monthly': monthly_seasonality,
            'weekly': weekly_seasonality,
            'overall_avg': 0
        }
    
    # Calculate monthly seasonality
    monthly_avg = df.groupby('month')[metric_col].mean()
    monthly_seasonality = (monthly_avg / overall_avg).to_dict()
    
    # Calculate weekly seasonality
    weekly_avg = df.groupby('week_of_month')[metric_col].mean()
    weekly_seasonality = (weekly_avg / overall_avg).to_dict()
    
    return {
        'monthly': monthly_seasonality,
        'weekly': weekly_seasonality,
        'overall_avg': overall_avg
    }


def get_period_seasonality_index(start_date, end_date, seasonality_factors):
    """
    Calculate average seasonality index for a given period
    
    Args:
        start_date: Start date of period (datetime or string)
        end_date: End date of period (datetime or string)
        seasonality_factors: Output from detect_seasonality()
        
    Returns:
        float: Average seasonality index for the period (1.0 = average)
    """
    start_date = pd.to_datetime(start_date)
    end_date = pd.to_datetime(end_date)
    
    # Create date range
    date_range = pd.date_range(start_date, end_date, freq='D')
    
    # Get seasonality factor for each day
    daily_factors = []
    for date in date_range:
        month = date.month
        factor = seasonality_factors['monthly'].get(month, 1.0)
        daily_factors.append(factor)
    
    # Return average seasonality for the period
    return np.mean(daily_factors)


def adjust_for_seasonality(baseline_data, test_data, seasonality_factors):
    """
    Adjust metrics to remove seasonal effects
    
    Strategy:
    - Calculate seasonality index for baseline and test periods
    - Normalize both to "average seasonality" (1.0)
    - This makes periods comparable even if one is peak season and one is off-season
    
    Args:
        baseline_data: DataFrame with baseline period data
        test_data: DataFrame with test period data
        seasonality_factors: Output from detect_seasonality()
        
    Returns:
        tuple: (baseline_data_adjusted, test_data_adjusted, adjustment_info)
    """
    # Get date columns
    baseline_date_col = 'date' if 'date' in baseline_data.columns else 'segments.date'
    test_date_col = 'date' if 'date' in test_data.columns else 'segments.date'
    
    # Get date ranges
    baseline_start = pd.to_datetime(baseline_data[baseline_date_col].min())
    baseline_end = pd.to_datetime(baseline_data[baseline_date_col].max())
    test_start = pd.to_datetime(test_data[test_date_col].min())
    test_end = pd.to_datetime(test_data[test_date_col].max())
    
    # Calculate seasonality indices
    baseline_index = get_period_seasonality_index(baseline_start, baseline_end, seasonality_factors)
    test_index = get_period_seasonality_index(test_start, test_end, seasonality_factors)
    
    # Create adjusted data
    baseline_adjusted = baseline_data.copy()
    test_adjusted = test_data.copy()
    
    # Adjust metrics (normalize to seasonality index of 1.0)
    metric_cols = [
        'conversions',
        'conversion_value',
        'revenue',
        'purchases',
        'purchaseRevenue',
        'itemRevenue',
        'itemsPurchased'
    ]
    for col in metric_cols:
        if col in baseline_adjusted.columns:
            baseline_adjusted[col] = baseline_adjusted[col] / baseline_index
        if col in test_adjusted.columns:
            test_adjusted[col] = test_adjusted[col] / test_index
    
    adjustment_info = {
        'baseline_index': baseline_index,
        'test_index': test_index,
        'difference': abs(baseline_index - test_index),
        'adjustment_applied': baseline_index != test_index
    }
    
    return baseline_adjusted, test_adjusted, adjustment_info


def calculate_seasonal_adjusted_lift(baseline_metric, test_metric, baseline_index, test_index):
    """
    Calculate seasonality-adjusted lift percentage
    
    Args:
        baseline_metric: Baseline period metric value
        test_metric: Test period metric value
        baseline_index: Seasonality index for baseline period
        test_index: Seasonality index for test period
        
    Returns:
        dict with adjusted and unadjusted lift percentages
    """
    # Unadjusted lift
    unadjusted_lift = ((test_metric - baseline_metric) / baseline_metric) * 100
    
    # Normalized values (both adjusted to index=1.0)
    baseline_normalized = baseline_metric / baseline_index
    test_normalized = test_metric / test_index
    
    # Seasonality-adjusted lift
    adjusted_lift = ((test_normalized - baseline_normalized) / baseline_normalized) * 100
    
    return {
        'unadjusted_lift': unadjusted_lift,
        'adjusted_lift': adjusted_lift,
        'seasonality_effect': unadjusted_lift - adjusted_lift,
        'baseline_index': baseline_index,
        'test_index': test_index
    }


def print_seasonality_report(baseline_start, baseline_end, test_start, test_end, 
                            seasonality_factors, adjustment_info):
    """
    Print a formatted seasonality analysis report
    
    Args:
        baseline_start: Start date of baseline period
        baseline_end: End date of baseline period
        test_start: Start date of test period
        test_end: End date of test period
        seasonality_factors: Output from detect_seasonality()
        adjustment_info: Output from adjust_for_seasonality()
    """
    print("\n" + "="*80)
    print("SEASONALITY ANALYSIS")
    print("="*80)
    
    # Period information - handle both date and datetime objects
    baseline_start_str = baseline_start.date() if hasattr(baseline_start, 'date') else baseline_start
    baseline_end_str = baseline_end.date() if hasattr(baseline_end, 'date') else baseline_end
    test_start_str = test_start.date() if hasattr(test_start, 'date') else test_start
    test_end_str = test_end.date() if hasattr(test_end, 'date') else test_end
    
    print(f"\nBaseline Period: {baseline_start_str} to {baseline_end_str}")
    print(f"Test Period: {test_start_str} to {test_end_str}")
    
    # Seasonality indices
    print(f"\nSeasonality Indices:")
    print(f"  • Baseline Period: {adjustment_info['baseline_index']:.2f}x (1.0 = average season)")
    print(f"  • Test Period: {adjustment_info['test_index']:.2f}x (1.0 = average season)")
    
    # Interpretation
    baseline_label = "ABOVE average" if adjustment_info['baseline_index'] > 1.0 else "BELOW average"
    test_label = "ABOVE average" if adjustment_info['test_index'] > 1.0 else "BELOW average"
    
    print(f"\nPeriod Characteristics:")
    print(f"  • Baseline: {baseline_label} season ({abs((adjustment_info['baseline_index']-1)*100):.1f}% difference)")
    print(f"  • Test: {test_label} season ({abs((adjustment_info['test_index']-1)*100):.1f}% difference)")
    
    # Monthly seasonality factors
    print(f"\nMonthly Seasonality Factors (relative to average):")
    for month in range(1, 13):
        month_name = pd.Timestamp(year=2024, month=month, day=1).strftime('%B')
        factor = seasonality_factors['monthly'].get(month, 1.0)
        print(f"  • {month_name}: {factor:.2f}x")
    
    # Adjustment note
    if adjustment_info['adjustment_applied']:
        print(f"\n⚠️  SEASONALITY ADJUSTMENT APPLIED")
        print(f"   Test periods have different seasonal characteristics.")
        print(f"   Metrics have been adjusted to remove seasonal effects.")
        print(f"   Reported lifts are seasonality-adjusted.")
    else:
        print(f"\n✓ No significant seasonality difference between periods.")
    
    print("="*80 + "\n")


def identify_seasonal_periods(df, date_col='date', metric_col='conversions'):
    """
    Identify which periods are peak, average, or off-season
    
    Args:
        df: DataFrame with date and metric columns
        date_col: Name of date column
        metric_col: Name of metric column
        
    Returns:
        dict mapping month names to period type ('peak', 'average', 'off-season')
    """
    seasonality = detect_seasonality(df, date_col, metric_col)
    
    monthly_factors = seasonality['monthly']
    avg_factor = 1.0  # Average is normalized to 1.0
    
    # Define thresholds
    peak_threshold = 1.15  # 15% above average
    off_threshold = 0.85   # 15% below average
    
    periods = {}
    for month_num in range(1, 13):
        month_name = pd.Timestamp(year=2024, month=month_num, day=1).strftime('%B')
        factor = monthly_factors.get(month_num, 1.0)
        
        if factor >= peak_threshold:
            periods[month_name] = 'peak-season'
        elif factor <= off_threshold:
            periods[month_name] = 'off-season'
        else:
            periods[month_name] = 'average-season'
    
    return periods

