"""
Product Lifecycle Analysis Utilities
====================================
Functions to account for product lifecycle differences in test data
"""

import pandas as pd
import numpy as np


# Define typical product lifecycle characteristics by category type
PRODUCT_LIFECYCLE_CONFIGS = {
    'fast_replacement': {  # Items replaced frequently (sticks, balls, consumables)
        'replacement_cycle_days': 60,
        'conversion_rate_multiplier': 1.5,  # Higher natural conversion rate
        'examples': ['sticks', 'shafts', 'blades', 'pucks', 'balls', 'tape']
    },
    'medium_replacement': {  # Items replaced 2-4 times per year (skates, helmets, jerseys)
        'replacement_cycle_days': 120,
        'conversion_rate_multiplier': 1.0,  # Average baseline
        'examples': ['skates', 'helmets', 'jerseys', 'uniforms', 'socks']
    },
    'slow_replacement': {  # Items replaced 1-2 times per year (protective, bags)
        'replacement_cycle_days': 180,
        'conversion_rate_multiplier': 0.67,  # Lower natural conversion rate
        'examples': ['protective', 'pads', 'pants', 'bags', 'gloves']
    },
    'very_slow_replacement': {  # Items replaced once per year or less (apparel, accessories)
        'replacement_cycle_days': 360,
        'conversion_rate_multiplier': 0.33,  # Much lower conversion rate
        'examples': ['apparel', 'underwear', 'accessories', 'water bottles']
    }
}


def map_categories_to_lifecycle(categories):
    """
    Map category names to lifecycle types
    
    Args:
        categories: List of category names
        
    Returns:
        dict: {category: lifecycle_type}
    """
    category_lifecycle = {}
    
    for category in categories:
        category_lower = category.lower()
        
        # Check against each lifecycle config's examples
        if any(example in category_lower for example in PRODUCT_LIFECYCLE_CONFIGS['fast_replacement']['examples']):
            lifecycle = 'fast_replacement'
        elif any(example in category_lower for example in PRODUCT_LIFECYCLE_CONFIGS['medium_replacement']['examples']):
            lifecycle = 'medium_replacement'
        elif any(example in category_lower for example in PRODUCT_LIFECYCLE_CONFIGS['slow_replacement']['examples']):
            lifecycle = 'slow_replacement'
        elif any(example in category_lower for example in PRODUCT_LIFECYCLE_CONFIGS['very_slow_replacement']['examples']):
            lifecycle = 'very_slow_replacement'
        else:
            lifecycle = 'medium_replacement'  # Default
        
        category_lifecycle[category] = lifecycle
    
    return category_lifecycle


def calculate_expected_conversion_rate(categories, lifecycle_mapping, period_days):
    """
    Calculate expected conversion rate based on product lifecycle
    
    Args:
        categories: List of category names
        lifecycle_mapping: Output from map_categories_to_lifecycle()
        period_days: Number of days in the period
        
    Returns:
        float: Expected conversions based on natural replacement cycles
    """
    total_expected_conversions = 0
    
    for category in categories:
        lifecycle = lifecycle_mapping.get(category, 'medium_replacement')
        config = PRODUCT_LIFECYCLE_CONFIGS[lifecycle]
        
        # Calculate expected conversions per year based on replacement cycle
        conversions_per_year = 365 / config['replacement_cycle_days']
        
        # Scale to period
        conversions_in_period = (conversions_per_year / 365) * period_days
        
        total_expected_conversions += conversions_in_period
    
    return total_expected_conversions


def adjust_for_product_lifecycle(control_categories, test_categories, 
                                control_actual_conversions, test_actual_conversions,
                                period_days):
    """
    Adjust for product lifecycle differences between control and test groups
    
    Args:
        control_categories: List of categories in control group
        test_categories: List of categories in test group
        control_actual_conversions: Actual conversions for control group
        test_actual_conversions: Actual conversions for test group
        period_days: Number of days in the period
        
    Returns:
        dict with lifecycle-adjusted results
    """
    # Map categories to lifecycle types
    control_lifecycle = map_categories_to_lifecycle(control_categories)
    test_lifecycle = map_categories_to_lifecycle(test_categories)
    
    # Calculate expected conversion rates
    control_expected = calculate_expected_conversion_rate(
        control_categories, control_lifecycle, period_days
    )
    test_expected = calculate_expected_conversion_rate(
        test_categories, test_lifecycle, period_days
    )
    
    # Scale expected rates based on actual volumes (assume similar category-level volumes)
    # The calculation is per-category, but we need to scale to actual conversion volumes
    if control_expected > 0 and control_actual_conversions > 0:
        scale_factor = control_actual_conversions / control_expected
        # Keep control_expected as calculated (for baseline comparison)
        # but scale test_expected to real-world levels
        test_expected = test_expected * scale_factor
    
    # Calculate lifecycle advantage (ratio of expected rates)
    lifecycle_advantage = test_expected / control_expected if control_expected > 0 else 1.0
    
    # Adjust test group to account for lifecycle advantage
    # If test group naturally converts 1.5x faster, we adjust down to make them comparable
    test_adjusted_conversions = test_actual_conversions / lifecycle_advantage
    
    # Calculate adjusted lifts
    baseline_adjusted_lift = ((control_actual_conversions - control_expected) / control_expected * 100) if control_expected > 0 else 0
    test_adjusted_lift = ((test_adjusted_conversions - test_expected) / test_expected * 100) if test_expected > 0 else 0
    
    return {
        'control_lifecycle_map': control_lifecycle,
        'test_lifecycle_map': test_lifecycle,
        'control_expected_conversions': control_expected,
        'test_expected_conversions': test_expected,
        'control_actual_conversions': control_actual_conversions,
        'test_actual_conversions': test_actual_conversions,
        'test_adjusted_conversions': test_adjusted_conversions,
        'lifecycle_advantage': lifecycle_advantage,
        'control_vs_expected': control_actual_conversions / control_expected if control_expected > 0 else 0,
        'test_vs_expected': test_actual_conversions / test_expected if test_expected > 0 else 0,
        'test_adjusted_vs_expected': test_adjusted_conversions / test_expected if test_expected > 0 else 0,
        'baseline_adjusted_lift': baseline_adjusted_lift,
        'test_adjusted_lift': test_adjusted_lift
    }


def print_lifecycle_report(control_categories, test_categories, 
                          control_conversions, test_conversions,
                          period_days, lifecycle_results):
    """
    Print a formatted product lifecycle analysis report
    
    Args:
        control_categories: List of categories in control group
        test_categories: List of categories in test group
        control_conversions: Actual conversions for control group
        test_conversions: Actual conversions for test group
        period_days: Number of days in period
        lifecycle_results: Output from adjust_for_product_lifecycle()
    """
    print("\n" + "="*80)
    print("PRODUCT LIFECYCLE ANALYSIS")
    print("="*80)
    
    # Control group analysis
    print(f"\nControl Group (N={len(control_categories)} categories):")
    print(f"  • Actual Conversions: {control_conversions:,.0f}")
    print(f"  • Expected Conversions (lifecycle-based): {lifecycle_results['control_expected_conversions']:,.0f}")
    print(f"  • Performance vs Expected: {lifecycle_results['control_vs_expected']:.2f}x")
    
    # Show lifecycle distribution
    control_lifecycle_counts = {}
    for cat, lifecycle in lifecycle_results['control_lifecycle_map'].items():
        control_lifecycle_counts[lifecycle] = control_lifecycle_counts.get(lifecycle, 0) + 1
    
    print(f"  • Lifecycle Distribution:")
    for lifecycle, count in control_lifecycle_counts.items():
        avg_replacement_days = PRODUCT_LIFECYCLE_CONFIGS[lifecycle]['replacement_cycle_days']
        print(f"     - {lifecycle}: {count} categories (avg {avg_replacement_days} day cycle)")
    
    # Test group analysis
    print(f"\nTest Group (N={len(test_categories)} categories):")
    print(f"  • Actual Conversions: {test_conversions:,.0f}")
    print(f"  • Expected Conversions (lifecycle-based): {lifecycle_results['test_expected_conversions']:,.0f}")
    print(f"  • Performance vs Expected: {lifecycle_results['test_vs_expected']:.2f}x")
    
    # Show lifecycle distribution
    test_lifecycle_counts = {}
    for cat, lifecycle in lifecycle_results['test_lifecycle_map'].items():
        test_lifecycle_counts[lifecycle] = test_lifecycle_counts.get(lifecycle, 0) + 1
    
    print(f"  • Lifecycle Distribution:")
    for lifecycle, count in test_lifecycle_counts.items():
        avg_replacement_days = PRODUCT_LIFECYCLE_CONFIGS[lifecycle]['replacement_cycle_days']
        print(f"     - {lifecycle}: {count} categories (avg {avg_replacement_days} day cycle)")
    
    # Lifecycle advantage
    print(f"\nLifecycle Analysis:")
    advantage_pct = (lifecycle_results['lifecycle_advantage'] - 1) * 100
    if lifecycle_results['lifecycle_advantage'] > 1.0:
        print(f"  • Test Group has +{advantage_pct:.1f}% NATURAL advantage (shorter replacement cycles)")
    elif lifecycle_results['lifecycle_advantage'] < 1.0:
        print(f"  • Control Group has +{abs(advantage_pct):.1f}% NATURAL advantage (shorter replacement cycles)")
    else:
        print(f"  • Groups have similar lifecycle characteristics")
    
    # Adjusted results
    print(f"\nLifecycle-Adjusted Results:")
    print(f"  • Control vs Expected: {lifecycle_results['baseline_adjusted_lift']:+.1f}%")
    print(f"  • Test vs Expected (adjusted): {lifecycle_results['test_adjusted_lift']:+.1f}%")
    
    # Interpretation
    if lifecycle_results['test_adjusted_vs_expected'] > lifecycle_results['control_vs_expected']:
        advantage = (lifecycle_results['test_adjusted_vs_expected'] / lifecycle_results['control_vs_expected'] - 1) * 100
        print(f"  • Test group outperforming lifecycle-adjusted expectations by +{advantage:.1f}%")
    else:
        disadvantage = (lifecycle_results['test_adjusted_vs_expected'] / lifecycle_results['control_vs_expected'] - 1) * 100
        print(f"  • Test group underperforming lifecycle-adjusted expectations by {disadvantage:.1f}%")
    
    print("="*80 + "\n")


def get_lifecycle_summary(control_categories, test_categories):
    """
    Get a quick summary of lifecycle characteristics for reporting
    
    Args:
        control_categories: List of categories in control group
        test_categories: List of categories in test group
        
    Returns:
        dict with summary statistics
    """
    control_lifecycle = map_categories_to_lifecycle(control_categories)
    test_lifecycle = map_categories_to_lifecycle(test_categories)
    
    # Calculate average replacement cycles
    control_cycles = [PRODUCT_LIFECYCLE_CONFIGS[v]['replacement_cycle_days'] for v in control_lifecycle.values()]
    test_cycles = [PRODUCT_LIFECYCLE_CONFIGS[v]['replacement_cycle_days'] for v in test_lifecycle.values()]
    
    return {
        'control_avg_cycle_days': np.mean(control_cycles) if control_cycles else 0,
        'test_avg_cycle_days': np.mean(test_cycles) if test_cycles else 0,
        'control_categories': len(control_categories),
        'test_categories': len(test_categories),
        'lifecycle_advantage': np.mean(test_cycles) / np.mean(control_cycles) if control_cycles and test_cycles else 1.0
    }

